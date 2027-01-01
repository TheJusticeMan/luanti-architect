# Luanti Architect companion mod

Install this folder as `worldmods/luanti_architect` in the target world and add `load_mod_luanti_architect = true` to `world.mt`, then restart the server. In the server's Luanti configuration (`--config` file or user config), add:

```ini
secure.http_mods = luanti_architect
luanti_architect.bridge_url = http://127.0.0.1:8080
luanti_architect.token = <same random token printed by node serve.mjs>
```

`secure.http_mods` grants this mod permission to make HTTP requests. Use a Luanti build with cURL support. The mod accepts runs up to 2,000,000 blocks in 8,000-block chunks: it preflights every chunk (registered nodes, coordinates, duplicates, protection, and facedir capability for auto-rotated stairs), emerges required mapblocks in bounded batches, then downloads the chunks again to apply nodes. Stair directions are converted with `core.dir_to_facedir`; the mod never loads or executes Lua code received over HTTP.

The app and world server must be able to reach each other at the configured URL. If either runs in a container, `127.0.0.1` is that container—not the host. For a Docker-host split, bind the bridge with `HOST=0.0.0.0`, publish the port, and firewall it to the trusted host/network; do not expose the bridge publicly. Keep only the intended world instance connected while running a build; all instances sharing the same token can receive the next job.

Runs that place `default:sapling`, `default:junglesapling`, `default:pine_sapling`, or `default:acacia_sapling` invoke the matching Minetest Game `default.grow_new_*_tree(pos)` function after all plan blocks are written. Preflight reads the relevant schematic bounds, checks the full growth envelope for protection/map limits, and emerges its mapblocks first. A run is limited to 256 growing saplings and 200,000 growth-envelope positions; blocked growth is reported rather than counted as success. Other sapling species are placed normally.

By default, any protected position rejects the whole job before it changes the world. The optional `luanti_architect.allow_protected = true` setting bypasses that safeguard; do not enable it on worlds where protection should be honored.
