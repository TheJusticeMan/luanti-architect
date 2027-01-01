local modname = core.get_current_modname()
local http = core.request_http_api()
local bridge_url = (core.settings:get("luanti_architect.bridge_url") or "http://127.0.0.1:8080"):gsub("/+$", "")
local token = core.settings:get("luanti_architect.token") or ""
local max_blocks = 2000000
local chunk_blocks = 8000
local batch_size = 5000
local facing_dirs = {
	["+x"] = {x = 1, y = 0, z = 0},
	["-x"] = {x = -1, y = 0, z = 0},
	["+z"] = {x = 0, y = 0, z = 1},
	["-z"] = {x = 0, y = 0, z = -1},
}
local sapling_growth_specs = {
	["default:sapling"] = {function_name = "grow_new_apple_tree", tree_node = "default:tree", schematics = {{file = "apple_tree_from_sapling.mts", offset = {x = -3, y = -1, z = -3}}}},
	["default:junglesapling"] = {function_name = "grow_new_jungle_tree", tree_node = "default:jungletree", schematics = {{file = "jungle_tree_from_sapling.mts", offset = {x = -2, y = -1, z = -2}}}},
	["default:pine_sapling"] = {function_name = "grow_new_pine_tree", tree_node = "default:pine_tree", schematics = {
		{file = "pine_tree_from_sapling.mts", offset = {x = -2, y = -1, z = -2}},
		{file = "small_pine_tree_from_sapling.mts", offset = {x = -2, y = -1, z = -2}},
	}},
	["default:acacia_sapling"] = {function_name = "grow_new_acacia_tree", tree_node = "default:acacia_tree", schematics = {{file = "acacia_tree_from_sapling.mts", offset = {x = -4, y = -1, z = -4}}}},
}
local sapling_growth_cache = {}
local max_sapling_growths = 256
local max_growth_check_cells = 200000
local polling = false
local processing = false
local last_error = nil
local poll

local function sapling_growth_info(node_name)
	local cached = sapling_growth_cache[node_name]
	if cached then
		if cached.error then return nil, cached.error end
		return cached
	end
	local spec = sapling_growth_specs[node_name]
	if not spec then return nil end
	local default_mod = default
	local grower = type(default_mod) == "table" and default_mod[spec.function_name] or nil
	if type(grower) ~= "function" then
		local message = "required Minetest Game function default." .. spec.function_name .. " is unavailable"
		sapling_growth_cache[node_name] = {error = message}
		return nil, message
	end
	local modpath = core.get_modpath("default")
	if not modpath or type(core.read_schematic) ~= "function" then
		local message = "Minetest Game schematics are unavailable for " .. node_name
		sapling_growth_cache[node_name] = {error = message}
		return nil, message
	end
	local bounds = {min = {x = math.huge, y = math.huge, z = math.huge}, max = {x = -math.huge, y = -math.huge, z = -math.huge}}
	for _, schematic_spec in ipairs(spec.schematics) do
		local schematic = core.read_schematic(modpath .. "/schematics/" .. schematic_spec.file, {})
		local size = schematic and schematic.size
		if type(size) ~= "table" then
			local message = "could not read Minetest Game schematic " .. schematic_spec.file
			sapling_growth_cache[node_name] = {error = message}
			return nil, message
		end
		for _, axis in ipairs({"x", "y", "z"}) do
			if type(size[axis]) ~= "number" or size[axis] < 1 or size[axis] % 1 ~= 0 then
				local message = "invalid Minetest Game schematic dimensions in " .. schematic_spec.file
				sapling_growth_cache[node_name] = {error = message}
				return nil, message
			end
			local low = schematic_spec.offset[axis]
			bounds.min[axis] = math.min(bounds.min[axis], low)
			bounds.max[axis] = math.max(bounds.max[axis], low + size[axis] - 1)
		end
	end
	local info = {grower = grower, function_name = spec.function_name, tree_node = spec.tree_node, bounds = bounds}
	sapling_growth_cache[node_name] = info
	return info
end

local function log_once(message)
	if last_error ~= message then
		core.log("warning", "[luanti_architect] " .. message)
		last_error = message
	end
end

if not http then
	core.log("error", "[luanti_architect] HTTP API unavailable. Enable secure.http_mods = luanti_architect and use a Luanti build with cURL.")
	return
end
if token == "" then
	core.log("error", "[luanti_architect] Set luanti_architect.token in the Luanti configuration; bridge polling is disabled.")
	return
end

local function request(method, path, body, callback)
	local request_data = {
		url = bridge_url .. path,
		method = method,
		timeout = 30,
		extra_headers = {
			"Authorization: Bearer " .. token,
			"Content-Type: application/json",
			"Accept: application/json",
		},
		quiet = true,
	}
	if body then request_data.data = core.write_json(body) end
	http.fetch(request_data, callback)
end

local function decode_response(result)
	if not result or not result.succeeded or result.code < 200 or result.code >= 300 then
		local code = result and result.code and ("HTTP " .. result.code) or "network error"
		return nil, code
	end
	local decoded = core.parse_json(result.data or "")
	if type(decoded) ~= "table" then return nil, "invalid JSON from bridge" end
	return decoded
end

local function acknowledge(job_id, success, message, done)
	request("POST", "/api/bridge/ack", {id = job_id, success = success, message = message}, function(result)
		local response, err = decode_response(result)
		if not response then log_once("could not report build result to bridge: " .. err) end
		if done then done() end
	end)
end

local function fail_job(job, message)
	core.log("warning", "[luanti_architect] Rejected/failed build: " .. tostring(message))
	acknowledge(job.id, false, tostring(message), function()
		processing = false
		core.after(0, poll)
	end)
end

local function fetch_chunk(job, index, callback)
	request("GET", "/api/bridge/jobs/" .. job.id .. "/chunks/" .. tostring(index), nil, function(result)
		local response, err = decode_response(result)
		if not response then callback(nil, "could not download chunk " .. index .. ": " .. err); return end
		if type(response.blocks) ~= "table" then callback(nil, "malformed chunk " .. index); return end
		callback(response.blocks)
	end)
end

local function report_progress(job, phase, completed, total, message)
	request("POST", "/api/bridge/progress", {
		id = job.id,
		phase = phase,
		completed = completed,
		total = total,
		message = message,
	}, function(result)
		local _, err = decode_response(result)
		if err then log_once("progress update failed: " .. err) end
	end)
end

local function validate_job_header(job)
	if type(job) ~= "table" or type(job.id) ~= "string" or #job.id ~= 32 or type(job.origin) ~= "table" then return nil, "malformed build header" end
	if type(job.blockCount) ~= "number" or job.blockCount % 1 ~= 0 or job.blockCount < 1 or job.blockCount > max_blocks then return nil, "build size is outside the allowed range" end
	if type(job.chunkCount) ~= "number" or job.chunkCount ~= math.ceil(job.blockCount / chunk_blocks) then return nil, "invalid build chunk count" end
	local origin = {}
	for _, axis in ipairs({"x", "y", "z"}) do
		local value = job.origin[axis]
		if type(value) ~= "number" or value % 1 ~= 0 or math.abs(value) > 30000 then return nil, "invalid build origin" end
		origin[axis] = value
	end
	return {id = job.id, origin = origin, blockCount = job.blockCount, chunkCount = job.chunkCount}
end

local function remember_mapblock(state, pos)
	local bx, by, bz = math.floor(pos.x / 16), math.floor(pos.y / 16), math.floor(pos.z / 16)
	state.mapblocks[bx .. "," .. by .. "," .. bz] = {x = bx, y = by, z = bz}
end

local function validate_chunk(job, blocks, state)
	if type(blocks) ~= "table" or #blocks < 1 or #blocks > chunk_blocks then return false, "chunk size is outside the allowed range" end
	local expected = math.min(chunk_blocks, job.blockCount - state.total)
	if #blocks ~= expected then return false, "chunk has an unexpected number of blocks" end
	for _, block in ipairs(blocks) do
		if type(block) ~= "table" or type(block.node) ~= "string" then return false, "malformed block entry" end
		for _, axis in ipairs({"x", "y", "z"}) do
			if type(block[axis]) ~= "number" or block[axis] % 1 ~= 0 then return false, "block coordinates must be integers" end
		end
		if block.x < 0 or block.x > 127 or block.z < 0 or block.z > 127 or block.y < -2048 or block.y > 2048 then return false, "block is outside plan bounds" end
		local pos = {x = job.origin.x + block.x, y = job.origin.y + block.y, z = job.origin.z + block.z}
		if math.abs(pos.x) > 31000 or math.abs(pos.y) > 31000 or math.abs(pos.z) > 31000 then return false, "build exceeds safe map bounds" end
		if block.node ~= "air" and (#block.node > 128 or not block.node:match("^[a-z0-9_]+:[a-z0-9_]+$")) then return false, "invalid node name" end
		local node_def = core.registered_nodes[block.node]
		if not node_def then return false, "unknown node: " .. block.node end
		if block.facing ~= nil then
			if type(block.facing) ~= "string" or not facing_dirs[block.facing] then return false, "invalid stair direction" end
			if node_def.paramtype2 ~= "facedir" and node_def.paramtype2 ~= "colorfacedir" then return false, "node does not support automatic stair rotation: " .. block.node end
		end
		local growth, growth_error = sapling_growth_info(block.node)
		if growth_error then return false, growth_error end
		if growth and #state.saplings >= max_sapling_growths then return false, "build contains more than " .. max_sapling_growths .. " saplings to grow" end
		local hash = core.hash_node_position(pos)
		if state.seen_positions[hash] then return false, "duplicate block position" end
		state.seen_positions[hash] = true
		if not core.settings:get_bool("luanti_architect.allow_protected", false) and core.is_protected(pos, "luanti_architect") then
			return false, "build touches a protected position at " .. pos.x .. "," .. pos.y .. "," .. pos.z
		end
		remember_mapblock(state, pos)
		if growth then
			local minp = {x = pos.x + growth.bounds.min.x, y = pos.y + growth.bounds.min.y, z = pos.z + growth.bounds.min.z}
			local maxp = {x = pos.x + growth.bounds.max.x, y = pos.y + growth.bounds.max.y, z = pos.z + growth.bounds.max.z}
			for _, axis in ipairs({"x", "y", "z"}) do
				if math.abs(minp[axis]) > 31000 or math.abs(maxp[axis]) > 31000 then return false, "tree growth area exceeds safe map bounds" end
			end
			local volume = (maxp.x - minp.x + 1) * (maxp.y - minp.y + 1) * (maxp.z - minp.z + 1)
			if state.growth_scan_positions + volume > max_growth_check_cells then return false, "tree growth preflight exceeds the safe scan limit" end
			state.growth_scan_positions = state.growth_scan_positions + volume
			if not core.settings:get_bool("luanti_architect.allow_protected", false) then
				for y = minp.y, maxp.y do for z = minp.z, maxp.z do for x = minp.x, maxp.x do
					local growth_pos = {x = x, y = y, z = z}
					if core.is_protected(growth_pos, "luanti_architect") then
						return false, "tree growth area touches a protected position at " .. x .. "," .. y .. "," .. z
					end
				end end end
			end
			for by = math.floor(minp.y / 16), math.floor(maxp.y / 16) do
				for bz = math.floor(minp.z / 16), math.floor(maxp.z / 16) do
					for bx = math.floor(minp.x / 16), math.floor(maxp.x / 16) do
						state.mapblocks[bx .. "," .. by .. "," .. bz] = {x = bx, y = by, z = bz}
					end
				end
			end
			state.saplings[#state.saplings + 1] = {node = block.node, pos = pos, grower = growth.grower, function_name = growth.function_name, tree_node = growth.tree_node}
		end
	end
	state.total = state.total + #blocks
	return true
end

local function build_mapblock_list(state)
	local list = {}
	for _, block in pairs(state.mapblocks) do list[#list + 1] = block end
	table.sort(list, function(a, b)
		if a.x ~= b.x then return a.x < b.x end
		if a.y ~= b.y then return a.y < b.y end
		return a.z < b.z
	end)
	return list
end

local function apply_job(job)
	local checked, header_error = validate_job_header(job)
	if not checked then fail_job(job, header_error); return end
	job = checked
	local state = {total = 0, seen_positions = {}, mapblocks = {}, saplings = {}, growth_scan_positions = 0}
	local function apply_chunks()
		local chunk_index = 0
		local applied = 0
		local function complete_success(grown)
			local message = "Applied " .. applied .. " blocks"
			if grown > 0 then message = message .. " and grew " .. grown .. " saplings" end
			message = message .. " at " .. job.origin.x .. "," .. job.origin.y .. "," .. job.origin.z .. "."
			core.log("action", "[luanti_architect] " .. message)
			acknowledge(job.id, true, message, function() processing = false; core.after(0, poll) end)
		end
		local function grow_saplings(index, grown)
			if index > #state.saplings then complete_success(grown); return end
			local sapling = state.saplings[index]
			local ok, grow_error = pcall(sapling.grower, sapling.pos)
			if not ok then
				fail_job(job, "tree growth failed for " .. sapling.node .. " at " .. sapling.pos.x .. "," .. sapling.pos.y .. "," .. sapling.pos.z .. " after " .. applied .. " blocks: " .. tostring(grow_error))
				return
			end
			local grown_node = core.get_node(sapling.pos).name
			if grown_node ~= sapling.tree_node then
				fail_job(job, "tree growth failed for " .. sapling.node .. " at " .. sapling.pos.x .. "," .. sapling.pos.y .. "," .. sapling.pos.z .. "; expected " .. sapling.tree_node .. ", got " .. grown_node .. ". Leave room around saplings")
				return
			end
			grown = grown + 1
			report_progress(job, "grow", grown, #state.saplings, "Grew " .. grown .. " / " .. #state.saplings .. " saplings.")
			core.after(0, function() grow_saplings(index + 1, grown) end)
		end
		local function next_chunk()
			if chunk_index >= job.chunkCount then
				if #state.saplings > 0 then grow_saplings(1, 0) else complete_success(0) end
				return
			end
			fetch_chunk(job, chunk_index, function(blocks, err)
				if not blocks then fail_job(job, err .. " after " .. applied .. " writes"); return end
				local index = 1
			local function write_batch()
				local stop = math.min(index + batch_size - 1, #blocks)
				local ok, write_error = pcall(function()
					for i = index, stop do
						local block = blocks[i]
						local pos = {x = job.origin.x + block.x, y = job.origin.y + block.y, z = job.origin.z + block.z}
						local node = {name = block.node}
						if block.facing then node.param2 = core.dir_to_facedir(facing_dirs[block.facing]) end
						core.set_node(pos, node)
					end
				end)
				if not ok then fail_job(job, "write failed after " .. applied .. " blocks: " .. tostring(write_error)); return end
				applied = applied + stop - index + 1
				index = stop + 1
				if index <= #blocks then core.after(0, write_batch)
				else
					chunk_index = chunk_index + 1
					report_progress(job, "apply", applied, job.blockCount, "Applied " .. applied .. " / " .. job.blockCount .. " blocks.")
					core.after(0, next_chunk)
				end
				end
			write_batch()
			end)
		end
		next_chunk()
	end
	local function emerge_blocks(mapblocks)
		local cursor = 1
		local function emerge_batch()
			if cursor > #mapblocks then apply_chunks(); return end
			local batch_end = math.min(cursor + 31, #mapblocks)
			local pending = batch_end - cursor + 1
			local emerge_error = nil
			local function on_emerged(_, action, calls_remaining)
				if action == core.EMERGE_CANCELLED or action == core.EMERGE_ERRORED then
					emerge_error = "could not generate/load a required mapblock (action " .. tostring(action) .. ")"
				end
				if calls_remaining == 0 then
					pending = pending - 1
					if pending == 0 then
						if emerge_error then fail_job(job, emerge_error)
						else
							report_progress(job, "emerge", batch_end, #mapblocks, "Loaded " .. batch_end .. " / " .. #mapblocks .. " required mapblocks.")
							emerge_batch()
						end
				end
				end
			end
			for i = cursor, batch_end do
				local block = mapblocks[i]
				local minp = {x = block.x * 16, y = block.y * 16, z = block.z * 16}
				core.emerge_area(minp, {x = minp.x + 15, y = minp.y + 15, z = minp.z + 15}, on_emerged)
			end
			cursor = batch_end + 1
		end
		emerge_batch()
	end
	local function preflight_chunk(index)
		if index >= job.chunkCount then
			if state.total ~= job.blockCount then fail_job(job, "preflight block count did not match job header"); return end
			emerge_blocks(build_mapblock_list(state))
			return
		end
		fetch_chunk(job, index, function(blocks, err)
			if not blocks then fail_job(job, err .. " during preflight"); return end
			local ok, validation_error = validate_chunk(job, blocks, state)
			if not ok then fail_job(job, validation_error); return end
			if (index + 1) % 10 == 0 or index + 1 == job.chunkCount then
				report_progress(job, "preflight", state.total, job.blockCount, "Preflight validated " .. state.total .. " / " .. job.blockCount .. " blocks.")
			end
			core.after(0, function() preflight_chunk(index + 1) end)
		end)
	end
	report_progress(job, "preflight", 0, job.blockCount, "Preflighting all " .. job.blockCount .. " blocks before placement…")
	preflight_chunk(0)
end

poll = function()
	if polling or processing then return end
	polling = true
	request("GET", "/api/bridge/next", nil, function(result)
		polling = false
		local response, err = decode_response(result)
		if not response then
			log_once("bridge poll failed (" .. err .. "); retrying")
			core.after(3, poll)
			return
		end
		last_error = nil
		if response.job then
			processing = true
			apply_job(response.job)
		else
			core.after(2, poll)
		end
	end)
end

core.log("action", "[luanti_architect] Connected to local bridge at " .. bridge_url)
core.after(1, poll)
