# SPDX-License-Identifier: GPL-3.0-or-later
"""Sync a GitHub Release and its assets to GitCode (API v5).

Dual-track guardrails:
  1. PoE2 (`poe2-v*`): verify SHA256SUMS.txt matches the GitHub Release asset set 1:1,
     enforces the 18-asset closed set with `pob2-engine.zip` and `pob2-zh-pack.zip` for
     `poe2-v0.1.3+` (historical `poe2-v0.1.2` exempted at 16 assets), and ensures every
     required asset is present in `mirrored_names`. PoE1 (`v*`) remains untouched.
  2. Fail-closed same-name same-size skip (both tracks): never skip checksums, signatures,
     or small metadata files (`SHA256SUMS.txt`, `SHA256SUMS.txt.sig`, `*.sig`, `*.sha256`,
     `*.txt`, `*.json`). Emit a `::warning::` annotation on skip; download & verify new
     assets to `tmp_file` BEFORE deleting existing GitCode attachments.
  3. `FORCE_REUPLOAD=true` (or `--force-reupload`) disables skip logic and forces reupload.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path

NEVER_SKIP_EXACT = frozenset({"SHA256SUMS.txt", "SHA256SUMS.txt.sig"})
NEVER_SKIP_SUFFIXES = (".sig", ".sha256", ".txt", ".json")
POE2_REQUIRED_BUNDLES = frozenset({"pob2-engine.zip", "pob2-zh-pack.zip"})
POE2_LEGACY_16_ASSET_TAGS = frozenset({"poe2-v0.1.2"})
POE2_LEGACY_ASSET_COUNT = 16
POE2_MIN_ASSET_COUNT = 18


def parse_bool_env(raw: str | None) -> bool:
    return (raw or "").strip().lower() in ("1", "true", "yes", "on")


def is_valid_positive_size(val: object) -> bool:
    return isinstance(val, int) and not isinstance(val, bool) and val > 0


def is_never_skip_asset(name: str) -> bool:
    return name in NEVER_SKIP_EXACT or name.lower().endswith(NEVER_SKIP_SUFFIXES)


def extract_remote_attachments(
    attach_files_resp: object,
    gc_rel: object,
) -> dict[str, int | None]:
    """Return mapping of existing GitCode attachment name -> verified positive int size or None."""
    items: list[object] = []
    if isinstance(attach_files_resp, list):
        items = attach_files_resp
    elif isinstance(gc_rel, Mapping):
        fallback = gc_rel.get("assets") or gc_rel.get("attach_files") or []
        if isinstance(fallback, list):
            items = fallback

    out: dict[str, int | None] = {}
    for item in items:
        if not isinstance(item, Mapping):
            continue
        raw_name = item.get("name")
        if not isinstance(raw_name, str) or not raw_name.strip():
            continue
        name = raw_name.strip()
        raw_size = item.get("size")
        out[name] = raw_size if is_valid_positive_size(raw_size) else None
    return out


def should_skip_reupload(
    name: str,
    gh_size: object,
    remote_attachments: Mapping[str, int | None],
    force_reupload: bool,
) -> bool:
    """Fail-closed check: skip delete+reupload only on verified positive integer byte match."""
    if force_reupload or is_never_skip_asset(name):
        return False
    if name not in remote_attachments:
        return False
    remote_size = remote_attachments[name]
    if not is_valid_positive_size(remote_size) or not is_valid_positive_size(gh_size):
        return False
    return remote_size == gh_size


def parse_sha256sums_filenames(sha256sums_text: str, tag: str) -> set[str]:
    parsed: set[str] = set()
    for raw_line in sha256sums_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)
        if len(parts) != 2:
            raise SystemExit(f"Malformed SHA256SUMS.txt line for {tag}: {raw_line!r}")
        digest, fname = parts[0], parts[1].strip().lstrip("*")
        if (
            len(digest) != 64
            or any(c not in "0123456789abcdefABCDEF" for c in digest)
            or not fname
        ):
            raise SystemExit(f"Malformed SHA256SUMS.txt entry for {tag}: {raw_line!r}")
        if fname in parsed:
            raise SystemExit(f"Duplicate SHA256SUMS.txt entry for {tag}: {fname}")
        parsed.add(fname)
    return parsed


def format_skip_warning(name: str, gh_size: int) -> str:
    return (
        f"::warning::Skipped unchanged asset {name} ({gh_size} bytes; same-name same-size on GitCode). "
        "Set FORCE_REUPLOAD=true or pass --force-reupload if content changed with identical size."
    )


def verify_downloaded_asset(tmp_file: Path, name: str, gh_size: object, tag: str) -> tuple[int, str | None]:
    size = tmp_file.stat().st_size
    if size <= 0:
        raise SystemExit(f"Downloaded GitHub asset {name} for {tag} is empty (0 bytes).")
    if is_valid_positive_size(gh_size) and size != gh_size:
        raise SystemExit(
            f"Downloaded GitHub asset {name} for {tag} size mismatch: expected {gh_size}, got {size}."
        )
    sums_text: str | None = None
    if name == "SHA256SUMS.txt":
        sums_text = tmp_file.read_text(encoding="utf-8")
        parse_sha256sums_filenames(sums_text, tag)
    return size, sums_text


def sync_asset_download_first(
    name: str,
    gh_size: object,
    tag: str,
    tmp_file: Path,
    exists_remotely: bool,
    download_fn: Callable[[Path], None],
    delete_fn: Callable[[], None],
    upload_fn: Callable[[Path], None],
) -> tuple[int, str | None]:
    """Download and verify into `tmp_file` BEFORE deleting/uploading on GitCode."""
    try:
        download_fn(tmp_file)
        size, sums_text = verify_downloaded_asset(tmp_file, name, gh_size, tag)
        if exists_remotely:
            delete_fn()
        upload_fn(tmp_file)
        return size, sums_text
    finally:
        tmp_file.unlink(missing_ok=True)


def verify_mirrored_release(
    tag: str,
    github_asset_names: set[str],
    mirrored_names: set[str],
    sha256sums_text: str | None,
) -> str | None:
    """Verify PoE2 release closed set against GitHub assets and SHA256SUMS.txt.

    PoE1 (`v*`) tags are intentionally left untouched and return None.
    """
    if not tag.startswith("poe2-v"):
        return None
    if sha256sums_text is None:
        raise SystemExit(
            f"PoE2 release {tag} is missing SHA256SUMS.txt on GitCode mirror; cannot derive expected assets."
        )
    parsed_sum_filenames = parse_sha256sums_filenames(sha256sums_text, tag)
    github_hashed_targets = github_asset_names - NEVER_SKIP_EXACT

    missing_from_sums = sorted(github_hashed_targets - parsed_sum_filenames)
    extra_in_sums = sorted(parsed_sum_filenames - github_hashed_targets)
    if missing_from_sums or extra_in_sums:
        details: list[str] = []
        if missing_from_sums:
            details.append(f"missing from SHA256SUMS.txt: {', '.join(missing_from_sums)}")
        if extra_in_sums:
            details.append(f"extra in SHA256SUMS.txt: {', '.join(extra_in_sums)}")
        raise SystemExit(
            f"PoE2 release {tag} SHA256SUMS.txt does not match GitHub Release assets ({'; '.join(details)})."
        )

    is_legacy_16 = tag in POE2_LEGACY_16_ASSET_TAGS
    if not is_legacy_16:
        missing_bundles = sorted(POE2_REQUIRED_BUNDLES - parsed_sum_filenames)
        if missing_bundles:
            raise SystemExit(
                f"PoE2 release {tag} SHA256SUMS.txt is missing required dual bundle(s): {', '.join(missing_bundles)}"
            )

    required_poe2 = set(NEVER_SKIP_EXACT) | parsed_sum_filenames
    min_assets = POE2_LEGACY_ASSET_COUNT if is_legacy_16 else POE2_MIN_ASSET_COUNT
    if len(required_poe2) < min_assets:
        raise SystemExit(
            f"PoE2 release {tag} resolved only {len(required_poe2)} assets (expected >= {min_assets})."
        )

    missing_mirrored = sorted(required_poe2 - mirrored_names)
    if missing_mirrored:
        raise SystemExit(
            f"PoE2 release {tag} is missing required SEA/runtime/bundle/checksum asset(s) on GitCode mirror: "
            f"{', '.join(missing_mirrored)}"
        )
    return (
        f"Verified all {len(required_poe2)} PoE2 SEA/runtime/bundle/checksum assets "
        f"(exact match with GitHub Release and SHA256SUMS.txt) mirrored for {tag}."
    )


def req_json(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: dict[str, object] | None = None,
) -> tuple[int, object]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    hdrs = dict(headers)
    if data is not None:
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read()
            return resp.status, (json.loads(raw.decode("utf-8")) if raw else {})
    except urllib.error.HTTPError as exc:
        raw_err = exc.read().decode("utf-8", errors="replace")
        return exc.code, raw_err


def sync_release_from_env(force_reupload_cli: bool = False) -> None:
    gh_repo = os.environ["GITHUB_REPOSITORY"]
    gh_token = os.environ["GITHUB_TOKEN"]
    gc_owner = os.environ["GITCODE_OWNER"]
    gc_repo = os.environ["GITCODE_REPO"]
    gc_token = os.environ["GITCODE_TOKEN"]
    tag = os.environ["SYNC_TAG"].strip()
    force_reupload = force_reupload_cli or parse_bool_env(os.environ.get("FORCE_REUPLOAD"))
    if not tag:
        raise SystemExit("SYNC_TAG is empty.")

    gc_base = f"https://api.gitcode.com/api/v5/repos/{gc_owner}/{gc_repo}"
    tag_q = urllib.parse.quote(tag, safe="")

    gh_headers = {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {gh_token}",
        "User-Agent": "pob4agents-gitcode-mirror/1.0",
    }
    gc_headers = {
        "Accept": "application/json",
        "PRIVATE-TOKEN": gc_token,
        "User-Agent": "pob4agents-gitcode-mirror/1.0",
    }

    st, gh_rel = req_json("GET", f"https://api.github.com/repos/{gh_repo}/releases/tags/{tag_q}", gh_headers)
    if st != 200 or not isinstance(gh_rel, dict):
        raise SystemExit(f"Failed to fetch GitHub release {tag}: HTTP {st}")

    rel_payload: dict[str, object] = {
        "tag_name": tag,
        "target_commitish": gh_rel.get("target_commitish") or "main",
        "name": gh_rel.get("name") or tag,
        "body": gh_rel.get("body") or f"Mirrored from GitHub release {tag}.",
        "prerelease": bool(gh_rel.get("prerelease", False)),
    }

    st_get, gc_rel = req_json("GET", f"{gc_base}/releases/tags/{tag_q}", gc_headers)
    if st_get == 200 and isinstance(gc_rel, dict):
        print(f"Reusing existing GitCode release for {tag}")
        req_json("PATCH", f"{gc_base}/releases/{tag_q}", gc_headers, rel_payload)
    else:
        st_new, _created = req_json("POST", f"{gc_base}/releases", gc_headers, rel_payload)
        if st_new not in (200, 201):
            raise SystemExit(f"Failed to create GitCode release {tag}: HTTP {st_new}")
        print(f"Created GitCode release for {tag}")

    st_list, listed = req_json("GET", f"{gc_base}/releases/{tag_q}/attach_files", gc_headers)
    remote_attachments = extract_remote_attachments(listed if st_list == 200 else None, gc_rel)

    def upload_via_presigned(file_name: str, file_path: Path) -> bool:
        name_q = urllib.parse.quote(file_name, safe="")
        st_u, info = req_json(
            "GET", f"{gc_base}/releases/{tag_q}/upload_url?file_name={name_q}", gc_headers
        )
        if st_u in (404, 405):
            return False
        if st_u != 200 or not isinstance(info, dict):
            raise SystemExit(f"Failed to get GitCode upload_url for {file_name}: HTTP {st_u}")
        put_url = str(info.get("url") or info.get("upload_url") or "").strip()
        if not put_url:
            raise SystemExit(f"GitCode upload_url response missing url for {file_name}")
        put_headers = {
            str(k): str(v)
            for k, v in (info.get("headers") or {}).items()
            if str(k).lower() not in ("authorization", "private-token")
        }
        put_headers.setdefault("Content-Type", "application/octet-stream")
        put_headers["Content-Length"] = str(file_path.stat().st_size)
        try:
            with file_path.open("rb") as fh:
                put_req = urllib.request.Request(put_url, data=fh, headers=put_headers, method="PUT")
                with urllib.request.urlopen(put_req, timeout=300) as resp:
                    if resp.status not in (200, 201, 204):
                        raise SystemExit(f"OBS PUT failed for {file_name}: HTTP {resp.status}")
        except urllib.error.HTTPError as exc:
            raise SystemExit(f"OBS PUT failed for {file_name}: HTTP {exc.code}") from exc
        return True

    def upload_via_multipart(file_name: str, file_path: Path) -> None:
        file_bytes = file_path.read_bytes()
        boundary = f"----pob4agents-{uuid.uuid4().hex}"
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{file_name}"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n"
        ).encode("utf-8") + file_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
        hdrs = {**gc_headers, "Content-Type": f"multipart/form-data; boundary={boundary}"}
        req = urllib.request.Request(
            f"{gc_base}/releases/{tag_q}/attach_files", data=body, headers=hdrs, method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                if resp.status not in (200, 201):
                    raise SystemExit(f"Multipart upload failed for {file_name}: HTTP {resp.status}")
        except urllib.error.HTTPError as exc:
            raise SystemExit(f"Multipart upload failed for {file_name}: HTTP {exc.code}") from exc

    raw_assets = gh_rel.get("assets") or []
    github_asset_names: set[str] = set()
    mirrored_names: set[str] = set()
    sha256sums_text: str | None = None
    skipped_count = 0

    with tempfile.TemporaryDirectory(prefix="gc-mirror-") as tmp:
        for asset in raw_assets:
            if not isinstance(asset, Mapping):
                continue
            name = str(asset.get("name") or "").strip()
            dl_url = str(asset.get("browser_download_url") or "").strip()
            if not name or not dl_url:
                continue
            if "/" in name or "\\" in name or name in (".", "..") or Path(name).name != name:
                raise SystemExit(f"Refusing unsafe GitHub release asset name for {tag}: {name!r}")
            github_asset_names.add(name)
            gh_size = asset.get("size")
            if should_skip_reupload(name, gh_size, remote_attachments, force_reupload):
                mirrored_names.add(name)
                skipped_count += 1
                print(format_skip_warning(name, int(gh_size)))
                continue

            dl_req = urllib.request.Request(
                dl_url,
                headers={
                    "Authorization": f"Bearer {gh_token}",
                    "User-Agent": "pob4agents-gitcode-mirror/1.0",
                },
            )
            tmp_file = Path(tmp) / name

            def _download(dest: Path, req: urllib.request.Request = dl_req) -> None:
                with urllib.request.urlopen(req, timeout=300) as resp, dest.open("wb") as dst:
                    shutil.copyfileobj(resp, dst, length=1024 * 1024)

            def _delete(asset_name: str = name) -> None:
                name_q = urllib.parse.quote(asset_name, safe="")
                req_json("DELETE", f"{gc_base}/releases/{tag_q}/attach_files/{name_q}", gc_headers)

            def _upload(src: Path, asset_name: str = name) -> None:
                if not upload_via_presigned(asset_name, src):
                    upload_via_multipart(asset_name, src)

            size, sums_text = sync_asset_download_first(
                name,
                gh_size,
                tag,
                tmp_file,
                name in remote_attachments,
                _download,
                _delete,
                _upload,
            )
            if sums_text is not None:
                sha256sums_text = sums_text
            mirrored_names.add(name)
            print(f"Synced asset: {name} ({size} bytes)")

    summary = verify_mirrored_release(tag, github_asset_names, mirrored_names, sha256sums_text)
    if summary:
        print(summary)
    print(
        f"GitCode release sync complete for {tag} "
        f"({len(mirrored_names)} assets, {skipped_count} skipped, force_reupload={force_reupload})."
    )


def _assert_exits(fn, expected_substr: str) -> None:
    try:
        fn()
    except SystemExit as exc:
        if expected_substr not in str(exc):
            raise AssertionError(f"Expected {expected_substr!r} in {str(exc)!r}") from exc
        return
    raise AssertionError(f"Expected SystemExit containing {expected_substr!r}, but succeeded")


def run_self_test() -> None:
    # Guardrail 2 & 3: skip logic, never-skip metadata/sigs, fail-closed size check, force_reupload
    remote = extract_remote_attachments(
        [
            {"name": "pob2-engine.zip", "size": 12_000_000},
            {"name": "pob2-zh-pack.zip", "size": 0},
            {"name": "bad-bool.zip", "size": True},
            {"name": "bad-str.zip", "size": "4096"},
            {"name": "bad-neg.zip", "size": -10},
            {"name": "missing-size.zip"},
            {"name": "SHA256SUMS.txt", "size": 2048},
            {"name": "SHA256SUMS.txt.sig", "size": 89},
            {"name": "extra.sig", "size": 89},
            {"name": "extra.sha256", "size": 64},
            {"name": "notes.txt", "size": 128},
            {"name": "pob2.json", "size": 512},
        ],
        None,
    )
    assert remote["pob2-engine.zip"] == 12_000_000
    assert remote["pob2-zh-pack.zip"] is None
    assert remote["bad-bool.zip"] is None
    assert remote["bad-str.zip"] is None
    assert remote["bad-neg.zip"] is None
    assert remote["missing-size.zip"] is None

    assert should_skip_reupload("pob2-engine.zip", 12_000_000, remote, False) is True
    assert should_skip_reupload("pob2-engine.zip", 12_000_001, remote, False) is False
    assert should_skip_reupload("pob2-engine.zip", 12_000_000, remote, True) is False
    assert should_skip_reupload("pob2-zh-pack.zip", 0, remote, False) is False
    assert should_skip_reupload("bad-bool.zip", True, remote, False) is False
    assert should_skip_reupload("bad-str.zip", 4096, remote, False) is False
    assert should_skip_reupload("bad-neg.zip", -10, remote, False) is False
    assert should_skip_reupload("missing-size.zip", 100, remote, False) is False
    for protected, sz in [
        ("SHA256SUMS.txt", 2048),
        ("SHA256SUMS.txt.sig", 89),
        ("extra.sig", 89),
        ("extra.sha256", 64),
        ("notes.txt", 128),
        ("pob2.json", 512),
    ]:
        assert should_skip_reupload(protected, sz, remote, False) is False

    # Guardrail 1: PoE2 18-asset (v0.1.3+), legacy v0.1.2 (16-asset), PoE1 untouched
    digest = "a" * 64
    posix = ("macos-arm64", "macos-x64", "linux-x64", "linux-arm64")
    poe2_hashed = [
        "pob4agents2-0.2.0-windows-x64.zip",
        "pob4agents2-windows-x64.zip",
        *[f"pob4agents2-0.2.0-{p}.tar.gz" for p in posix],
        *[f"pob4agents2-{p}.tar.gz" for p in posix],
        *[f"pob4agents2-runtime-0.2.0-{p}.tar.gz" for p in posix],
        "pob2-engine.zip",
        "pob2-zh-pack.zip",
    ]
    all_18 = set(poe2_hashed) | {"SHA256SUMS.txt", "SHA256SUMS.txt.sig"}
    sums_18 = "\n".join(f"{digest}  {name}" for name in poe2_hashed) + "\n"
    msg = verify_mirrored_release("poe2-v0.2.0", all_18, set(all_18), sums_18)
    assert msg is not None and "18" in msg
    _assert_exits(
        lambda: verify_mirrored_release("poe2-v0.2.0", all_18 | {"stray.zip"}, set(all_18), sums_18),
        "missing from SHA256SUMS.txt: stray.zip",
    )
    old_14 = [n for n in poe2_hashed if n not in POE2_REQUIRED_BUNDLES]
    old_16 = set(old_14) | {"SHA256SUMS.txt", "SHA256SUMS.txt.sig"}
    sums_14 = "\n".join(f"{digest}  {name}" for name in old_14) + "\n"
    for strict_tag in ("poe2-v0.1.3", "poe2-v0.2.0"):
        _assert_exits(
            lambda t=strict_tag: verify_mirrored_release(t, old_16, set(old_16), sums_14),
            "missing required dual bundle",
        )
    legacy_msg = verify_mirrored_release("poe2-v0.1.2", old_16, set(old_16), sums_14)
    assert legacy_msg is not None and "16" in legacy_msg
    _assert_exits(
        lambda: verify_mirrored_release("poe2-v0.1.2", old_16, old_16 - {old_14[0]}, sums_14),
        old_14[0],
    )
    _assert_exits(
        lambda: verify_mirrored_release("poe2-v0.2.0", all_18, all_18 - {"pob2-engine.zip"}, sums_18),
        "pob2-engine.zip",
    )
    assert verify_mirrored_release("v0.11.0", {"pob-win.zip"}, {"pob-win.zip"}, None) is None

    # Warning annotation & download-before-delete order
    warn_line = format_skip_warning("pob2-engine.zip", 12_000_000)
    assert warn_line.startswith("::warning::") and "FORCE_REUPLOAD" in warn_line
    with tempfile.TemporaryDirectory(prefix="gc-mirror-selftest-") as td:
        events: list[str] = []
        f1 = Path(td) / "pob2-engine.zip"
        sz, _ = sync_asset_download_first(
            "pob2-engine.zip", 5, "poe2-v0.2.0", f1, True,
            lambda p: (events.append("download"), p.write_bytes(b"hello")),
            lambda: events.append("delete"),
            lambda p: events.append(f"upload:{p.stat().st_size}"),
        )
        assert sz == 5 and events == ["download", "delete", "upload:5"] and not f1.exists()
        bad_events: list[str] = []
        f2 = Path(td) / "pob2-zh-pack.zip"
        _assert_exits(
            lambda: sync_asset_download_first(
                "pob2-zh-pack.zip", 10, "poe2-v0.2.0", f2, True,
                lambda p: (bad_events.append("download"), p.write_bytes(b"short")),
                lambda: bad_events.append("delete"),
                lambda _p: bad_events.append("upload"),
            ),
            "size mismatch",
        )
        assert bad_events == ["download"] and not f2.exists()

    print(
        "mirror_gitcode_release self-test passed "
        "(PoE2 18-asset + v0.1.2 16-asset, PoE1 untouched, download-before-delete, ::warning:: skip)."
    )


def main(argv: Sequence[str]) -> int:
    if len(argv) > 0 and argv[0] in ("--self-test", "self-test"):
        run_self_test()
        return 0
    force_cli = False
    for arg in argv:
        if arg == "--force-reupload":
            force_cli = True
        else:
            raise SystemExit(f"Unknown argument: {arg}")
    sync_release_from_env(force_reupload_cli=force_cli)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
