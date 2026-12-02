# SPDX-License-Identifier: GPL-3.0-only
"""Cross-verifier Ed25519 release public key parity and multi-key rotation tests."""

from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path

from pob2_cli.updater.signature import RELEASE_PUBLIC_KEYS, verify_sums

_REPO_ROOT = Path(__file__).resolve().parents[3]

_NEW_POE2_KEY = "l3DsmkCT6mnqf8EjFab6lZobva70LpYNbj7NVhXVKGI="
_LEGACY_KEY = "fvwea+k3NZ54EzRFCoMYgvZLy3XTkKGXxo2UPmsNZIM="
_EXPECTED_KEYS: tuple[str, ...] = (_NEW_POE2_KEY, _LEGACY_KEY)
_EXPECTED_NEW_KEY_SHA256 = "c708812fc9e4799b39479dbecd20acf1eda385123d180dbf7badb512487d6d9e"

# RFC 8032 section 7.1 TEST 1..3: (public_key_hex, message_hex, signature_hex)
_RFC_VECTORS: tuple[tuple[str, str, str], ...] = (
    (
        "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
        "",
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
        "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
    ),
    (
        "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
        "72",
        "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
    ),
    (
        "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
        "af82",
        "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac"
        "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
    ),
)


def _extract_quoted_keys(text: str, pattern: str) -> tuple[str, ...]:
    match = re.search(pattern, text, flags=re.DOTALL)
    assert match is not None, f"Could not locate release key block with pattern: {pattern}"
    return tuple(re.findall(r'"([A-Za-z0-9+/=]+)"', match.group(1)))


def _extract_sh_keys(text: str) -> tuple[str, ...]:
    match = re.search(r"RELEASE_PUBLIC_KEYS=\(([^)]*)\)", text, flags=re.DOTALL)
    assert match is not None, "Could not locate RELEASE_PUBLIC_KEYS=(...) in install-poe2.sh"
    tokens = [tok.strip().strip("\"'") for tok in match.group(1).split() if tok.strip()]
    return tuple(tokens)


def test_all_four_poe2_verifiers_share_exact_dual_release_public_keys() -> None:
    ps1_text = (_REPO_ROOT / "install-poe2.ps1").read_text(encoding="utf-8")
    sh_text = (_REPO_ROOT / "install-poe2.sh").read_text(encoding="utf-8")
    ts_text = (_REPO_ROOT / "poe2" / "packages" / "updater" / "src" / "net" / "signature.ts").read_text(
        encoding="utf-8"
    )

    ps1_keys = _extract_quoted_keys(ps1_text, r"\$ReleasePublicKeys\s*=\s*@\(([^)]*)\)")
    sh_keys = _extract_sh_keys(sh_text)
    ts_keys = _extract_quoted_keys(ts_text, r"export const RELEASE_PUBLIC_KEYS[^=]*=\s*\[([^\]]*)\]")

    assert RELEASE_PUBLIC_KEYS == _EXPECTED_KEYS
    assert ps1_keys == _EXPECTED_KEYS
    assert sh_keys == _EXPECTED_KEYS
    assert ts_keys == _EXPECTED_KEYS

    for key_b64 in RELEASE_PUBLIC_KEYS:
        raw = base64.b64decode(key_b64, validate=True)
        assert len(raw) == 32
    new_raw = base64.b64decode(_NEW_POE2_KEY, validate=True)
    assert hashlib.sha256(new_raw).hexdigest() == _EXPECTED_NEW_KEY_SHA256


def test_verify_sums_multi_key_rotation_accepts_both_trusted_keys_and_rejects_untrusted() -> None:
    keys_b64 = [base64.b64encode(bytes.fromhex(pk)).decode("ascii") for pk, _, _ in _RFC_VECTORS]
    msgs = [bytes.fromhex(m) for _, m, _ in _RFC_VECTORS]
    sigs_b64 = [base64.b64encode(bytes.fromhex(sig)).decode("ascii") for _, _, sig in _RFC_VECTORS]

    trusted_pair = (keys_b64[0], keys_b64[1])
    assert verify_sums(msgs[0], sigs_b64[0], keys=trusted_pair) is True
    assert verify_sums(msgs[1], sigs_b64[1], keys=trusted_pair) is True
    assert verify_sums(msgs[2], sigs_b64[2], keys=trusted_pair) is False
    assert verify_sums(msgs[0] + b"x", sigs_b64[0], keys=trusted_pair) is False
    assert verify_sums(msgs[1] + b"x", sigs_b64[1], keys=trusted_pair) is False


def test_release_poe2_workflow_references_poe2_environment_and_secret() -> None:
    wf_text = (_REPO_ROOT / ".github" / "workflows" / "release-poe2.yml").read_text(encoding="utf-8")
    assert 'environment "release-poe2"' in wf_text
    assert "environment: release-poe2" in wf_text
    assert "secrets.POE2_RELEASE_SIGNING_KEY" in wf_text
    assert 'environment "release":' not in wf_text
    assert "secrets.RELEASE_SIGNING_KEY" not in wf_text
