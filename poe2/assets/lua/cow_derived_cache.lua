-- SPDX-License-Identifier: GPL-3.0-only
-- Derived-stat cache isolation helpers for fast_calc_cow.lua (#34-B4: Tribute / Devotion).
local H = require("pob_host")
local M = {}

M.DEFAULT_DERIVED_STATS = { "Tribute", "Devotion" }

function M.normalize_stat_keys(list, fallback)
	local out, seen = {}, {}
	if type(list) == "table" then
		for i = 1, #list do
			local k = list[i]
			if type(k) == "string" and k ~= "" and not seen[k] then
				seen[k] = true
				out[#out + 1] = k
			end
		end
	end
	if #out == 0 and type(fallback) == "table" then
		for i = 1, #fallback do
			local k = fallback[i]
			if type(k) == "string" and k ~= "" and not seen[k] then
				seen[k] = true
				out[#out + 1] = k
			end
		end
	end
	return out
end

function M.merge_stat_keys(a, b)
	local out, seen = {}, {}
	for _, list in ipairs({ a, b }) do
		if type(list) == "table" then
			for i = 1, #list do
				local k = list[i]
				if type(k) == "string" and k ~= "" and not seen[k] then
					seen[k] = true
					out[#out + 1] = k
				end
			end
		end
	end
	return out
end

function M.values_match(cur, exp)
	if cur == nil and exp == nil then return true end
	if cur == nil or exp == nil then return false end
	if type(cur) == "number" and type(exp) == "number" then
		if cur ~= cur and exp ~= exp then return true end
		return math.abs(cur - exp) <= 1e-6 * math.max(1.0, math.abs(exp))
	end
	return cur == exp
end

function M.capture_derived_values(b, keys)
	local vals, present = {}, {}
	local out = b and b.calcsTab and b.calcsTab.mainOutput
	if type(out) ~= "table" then return vals, present end
	for i = 1, #keys do
		local k = keys[i]
		if out[k] ~= nil then
			vals[k] = out[k]
			present[k] = true
		end
	end
	return vals, present
end

function M.derived_values_differ(b, keys, baseline, present)
	local out = b and b.calcsTab and b.calcsTab.mainOutput
	if type(out) ~= "table" then return #keys > 0 end
	for i = 1, #keys do
		local k = keys[i]
		local cur = out[k]
		if (cur ~= nil) ~= (present[k] == true) then return true end
		if cur ~= nil and not M.values_match(cur, baseline[k]) then return true end
	end
	return false
end

function M.wipe_derived_stat_caches(b, keys)
	local ct = b and b.calcsTab
	if type(ct) == "table" then
		local targets = {
			ct.mainOutput,
			ct.calcsOutput,
			type(ct.mainEnv) == "table" and type(ct.mainEnv.player) == "table" and ct.mainEnv.player.output or nil,
			type(ct.calcsEnv) == "table" and type(ct.calcsEnv.player) == "table" and ct.calcsEnv.player.output or nil,
		}
		for idx = 1, 4 do
			local tbl = targets[idx]
			if type(tbl) == "table" then
				for i = 1, #keys do tbl[keys[i]] = nil end
			end
		end
		if type(ct.mainEnv) == "table" then ct.mainEnv.weaponSetEnvs = nil end
		if type(ct.calcsEnv) == "table" then ct.calcsEnv.weaponSetEnvs = nil end
	end
	if type(wipeGlobalCache) == "function" then wipeGlobalCache() end
end

function M.clear_derived_cache(b, params)
	params = type(params) == "table" and params or {}
	local keys = M.normalize_stat_keys(params.stats, M.DEFAULT_DERIVED_STATS)
	M.wipe_derived_stat_caches(b, keys)
	if b.spec and type(b.spec.BuildAllDependsAndPaths) == "function" then
		b.spec:BuildAllDependsAndPaths()
	end
	if b.configTab and type(b.configTab.BuildModList) == "function" then
		b.configTab:BuildModList()
	end
	b.buildFlag = true
	if params.rebuild ~= false then H.frame() end
	local out = (b.calcsTab and b.calcsTab.mainOutput) or {}
	local values = H.json_obj({})
	local baseline = type(params.baseline) == "table" and params.baseline or nil
	local matches_baseline = baseline ~= nil and true or nil
	for i = 1, #keys do
		local k = keys[i]
		if out[k] ~= nil then values[k] = out[k] end
		if baseline ~= nil and not M.values_match(out[k], baseline[k]) then
			matches_baseline = false
		end
	end
	return { ok = true, cleared = keys, values = values, matchesBaseline = matches_baseline }
end

return M
