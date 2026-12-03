-- SPDX-License-Identifier: GPL-3.0-only
-- PoE2 Direct Main-Pass Calculation RPC (`direct_calc`).
-- Runs `Modules.Calcs.buildOutput(build, "MAIN")` directly without UI sidebar / CALCS rebuild
-- overhead while preserving exact `get_stats` scalar flattening and `Build.lua` points parity.
local H = require("pob_host")
local M = {}

local function is_scalar(v)
	local t = type(v)
	return t == "number" or t == "string" or t == "boolean"
end

local function scalar_out(v)
	if type(v) == "number" and (v ~= v or v == math.huge or v == -math.huge) then
		return tostring(v)
	end
	return v
end

local function rpc_direct_calc(_params)
	local b = H.get_build({ rebuild = false })
	local ct = b.calcsTab
	local calcs_mod = (type(ct) == "table" and ct.calcs) or require("Modules.Calcs")
	if type(calcs_mod) ~= "table" or type(calcs_mod.buildOutput) ~= "function" then
		error("Modules.Calcs.buildOutput unavailable", 0)
	end
	if type(wipeGlobalCache) == "function" then wipeGlobalCache() end
	local spec = b.spec
	if type(spec) == "table" and type(spec.nodes) == "table" then
		for _, node in pairs(spec.nodes) do
			if type(node) == "table" then node.finalModList = node.modList end
		end
	end
	local env = calcs_mod.buildOutput(b, "MAIN")
	local main_out = (type(env) == "table" and type(env.player) == "table" and type(env.player.output) == "table")
		and env.player.output or {}
	local stats, n = H.json_obj({}), 0
	for k, v in pairs(main_out) do
		if type(k) == "string" then
			if is_scalar(v) then
				stats[k] = scalar_out(v)
				n = n + 1
			elseif type(v) == "table" then
				for ck, cv in pairs(v) do
					if type(ck) == "string" and is_scalar(cv) then
						stats[k .. ck] = scalar_out(cv)
						n = n + 1
					end
				end
			end
		end
	end
	local skill_flags = H.json_obj({})
	local raw_flags = type(env) == "table" and type(env.player) == "table"
		and type(env.player.mainSkill) == "table" and env.player.mainSkill.skillFlags or nil
	if type(raw_flags) == "table" then
		for k, v in pairs(raw_flags) do
			if type(k) == "string" and is_scalar(v) then skill_flags[k] = scalar_out(v) end
		end
	end
	local used, asc_used, sec_asc_used, sockets, ws1, ws2 = 0, 0, 0, 0, 0, 0
	if type(spec) == "table" and type(spec.CountAllocNodes) == "function" then
		local raw_used, au, sau, sk, u1, u2 = spec:CountAllocNodes()
		ws1, ws2 = tonumber(u1) or 0, tonumber(u2) or 0
		used = (tonumber(raw_used) or 0) - math.min(ws1, ws2)
		asc_used, sec_asc_used, sockets = tonumber(au) or 0, tonumber(sau) or 0, tonumber(sk) or 0
	end
	return {
		stats = stats,
		count = n,
		skillFlags = skill_flags,
		points = {
			used = used, ascUsed = asc_used, secondaryAscUsed = sec_asc_used, sockets = sockets,
			weaponSet1Used = ws1, weaponSet2Used = ws2,
		},
		outputRevision = b.outputRevision,
	}
end

M.rpc_handlers = {
	direct_calc = rpc_direct_calc,
}

return M
