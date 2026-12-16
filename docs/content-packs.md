# Content packs

**Status: tested in the game on 2026-12-16, with limits.** `forgepack` (30 items, 6 hero variants) is a live mod in both builds. The 10 levels are shipped as JSON in `ModTool\contrib\levels` and are built and installed by the user; each was played for one wave (all 10 on 32-bit, 3 on 64-bit). Details are in [feature-matrix.md](feature-matrix.md), the gaps in "What is not verified" below.

This page covers the **map pack** (10 generated levels), the **item pack** (30 custom items) and the **hero pack** (6 hero variants). The other mods developed in `contrib\mods` are described in `contrib\README.md`.

## One command

```
node tools/build-contrib.js [--out <dir>] [--write] [--no-maps] [--no-lua]
```

* checks every level JSON with the mapgen schema (cells, spawn reachability, step heights), **builds** every level into `<out>\maps\DD_FG_<name>.upk` from the stock skeleton map and **validates** the result (140 container checks plus "every spawn Note reaches the crystal on the generated navigation graph"). The `.upk` files go to a temp folder, never into `contrib` and never into the game folder (the tool refuses);
* regenerates, with `--write`, the three derived parts: `contrib/levels/index.json`, the data block of `contrib/mods/forgepack.lua` (between the `GEN:PACKDATA` markers; the Lua mod cannot read files, so the data is embedded) and the level previews below. Without `--write` an out-of-date part is a failure;
* syntax-checks every `contrib/mods/*.lua` (needs Lua 5.4: env `LUA_BIN`), and builds **`forge-content-staged-<version>.forgemod`** with `server/modpack.js` (a zip of all staged mods, `mod.json` carries `"status": "staged"`);
* writes `<out>\contrib-manifest.json` (status, every level with cell counts, hashes and spawn reachability, the package). Exit 0 = valid.

Tests: `node tests/contrib-content-tests.js <work dir outside the game>` (about 1100 checks, 30 s). The Lua side runs through luasim: `contrib/specs/forgepack.lua`.

Source of the generated data (all reproducible): `contrib/packs/gen-levels.js`, `gen-items.js`, `gen-heroes.js`. Edit those, run them, then `build-contrib.js --write`.

## The ten levels

All are `DD_Entryway_03`-skeleton wave maps (donor Kismet: waves, spawners, victory), ids `FG_<name>`, files `DD_FG_<name>.upk`, grid 128. Wave pacing is tuned with the `waves` block (final wave, first build time, enemy count multiplier, treasure chests). The preview legend: `#` floor, `S` spawn, `C` crystal, `P` player start, `+` prop.

| File | Name | Idea | Waves |
|---|---|---|---|
| `openfield` | Open Field | one big square, four corner spawns, scattered cover | 10 |
| `ring` | The Ring | a square ring road with four spokes into a central crystal chamber | 12 |
| `fourroads` | Four Roads | a cross: four 3-cell lanes from four courts | 10 |
| `labyrinth` | Stone Labyrinth | a 7x7 generated maze with a few loops, crystal in the middle | 10 |
| `pit` | Champions Pit | boss arena: raised dais (z 32) with the crystal, two entry tunnels | 15 |
| `snail` | Snail Shell | a tight spiral road into the centre | 12 |
| `infinity` | Figure Eight | two loops that cross at the crystal | 10 |
| `archipelago` | Archipelago | five islands, narrow wood bridges (2 cells) | 12 |
| `gauntlet` | The Gauntlet | one long road through three chokepoint rooms | 14 |
| `duel` | Duelling Circle | a tiny 10x10 cell ring | 8 |

Use: build with `build-contrib.js` (or `node tools/mapgen-cli.js build contrib/levels/ring.json --out <dir>`), copy the `.upk` to `UDKGame\CookedPCConsole` **before the game starts** (a file added while the game runs is not found), then `map DD_FG_Ring`. The Level editor page can do the same: Import file, Build, Install to game. See [maps-schema.md](maps-schema.md) for what is proven in the game: three sample maps (tiny arena, two lanes, spiral) were; these ten use only the same building blocks and were each played for one wave.

Known limits (from the schema notes): ramps and steps over 40 units do not exist, so the raised dais of the Champions Pit is 32 units; towers can be built anywhere (the donor's build-area volumes are dropped); flying enemies, the minimap picture and the forge/chest were not verified.

## Items

Format: the one of `customitems.lua`: `base` (a real template path) plus `fields` set on the new item (`UserEquipmentName`, `Level`, `MaxEquipmentLevel`, `WeaponDamageBonus`, `StatModifiers[slot]`, `PrimaryColorOverride`, sell worths). `forgepack.lua` creates them with the same calls (`ServerCreateDroppedEquipment`, then the fields, then `Server_Activate`) and registers the `pack` command, a Forge menu page "Content pack" and optional wave rewards.

| Console | Effect |
|---|---|
| `pack list [rarity or kind]` | list keys |
| `pack give <key>` | create the item (host or single player only) |
| `pack reward` | one random item, rarity from the settings |
| `pack heroes [install\|remove]` | write or remove the hero variant files |
| `pack status` | counts |

Settings (Mod settings > Content pack): `enabled`, `heroes`, `reward_every` (0 = off, else after every N-th finished wave the host gets an item), `reward_max` (rarity ceiling, which also rises with the waves), `banner`, `auto_class`.

### Balance

Items are budgeted with the item balancer (`server/ext/balance.js`, default settings, every item at its own max level, roll quality 0). Budget = per-level points of the rarity x `MaxEquipmentLevel`:

| Rarity | points per level | max level | example budget |
|---|---|---|---|
| common | 14 | 10-14 | 168 at level 12 |
| uncommon | 24 | 14-20 | 432 at level 18 |
| rare | 42 | 20-26 | 1008 at level 24 |
| epic | 72 | 26-32 | 2160 at level 30 |
| legendary | 120 | 30-40 | 4320 at level 36 |

Each item must score 90-100 % of its budget, below the strongest item of the real game (5001), with a score that never falls as the level rises, only positive stats, valid stat slots (never the unknown slot 10) and `checkChange`-valid values. The weakest item of a rarity must beat the average of the one below. The model is the balancer's documented yardstick, **not** the game's formula; whether a given stat value feels right in the game is not verified.

Stat slot meaning in the balancer: 0 hero health, 1 hero speed, 2 hero damage, 3 casting rate, 4 / 5 ability 1 / 2, 6 defense health, 7 defense attack rate, 8 defense damage, 9 defense area.

| Key | Name | Rarity | Kind | Max level | Score / budget |
|---|---|---|---|---|---|
| `rustwatch_blade` | Rustwatch Blade | common | weapon | 12 | 156 / 168 |
| `fieldhand_mallet` | Fieldhand Mallet | common | weapon | 10 | 135 / 140 |
| `ashwood_rod` | Ashwood Rod | common | weapon | 12 | 166 / 168 |
| `wayfarer_crossbow` | Wayfarer's Crossbow | common | weapon | 11 | 145 / 154 |
| `pilgrim_staff` | Pilgrim's Staff | common | weapon | 12 | 163 / 168 |
| `patchwork_boots` | Patchwork Boots | common | armor | 10 | 130 / 140 |
| `gloamsteel_katana` | Gloamsteel Katana | uncommon | weapon | 18 | 415 / 432 |
| `cobalt_warstaff` | Cobalt Warstaff | uncommon | weapon | 18 | 428 / 432 |
| `thornwhistle_repeater` | Thornwhistle Repeater | uncommon | weapon | 18 | 406 / 432 |
| `ironbark_spear` | Ironbark Spear | uncommon | weapon | 18 | 419 / 432 |
| `wardweaver_gauntlets` | Wardweaver Gauntlets | uncommon | armor | 16 | 358 / 384 |
| `hollowbark_mantle` | Hollowbark Mantle | uncommon | armor | 18 | 414 / 432 |
| `ember_sprite` | Ember Sprite | uncommon | pet | 16 | 380 / 384 |
| `cinder_hawk` | Cinder Hawk | uncommon | pet | 18 | 406 / 432 |
| `duskfang_cleaver` | Duskfang Cleaver | rare | weapon | 24 | 978 / 1008 |
| `stormcaller_staff` | Stormcaller Staff | rare | weapon | 24 | 937 / 1008 |
| `windrazor_bow` | Windrazor Bow | rare | weapon | 24 | 967 / 1008 |
| `moonlit_halberd` | Moonlit Halberd | rare | weapon | 24 | 999 / 1008 |
| `bastion_helm` | Bastion Helm | rare | armor | 24 | 948 / 1008 |
| `tidewalker_greaves` | Tidewalker Greaves | rare | armor | 22 | 897 / 924 |
| `quiet_watch_visage` | Visage of the Quiet Watch | rare | accessory | 22 | 860 / 924 |
| `pearl_serpent` | Pearl Serpent | rare | pet | 24 | 968 / 1008 |
| `emberguard_cuirass` | Emberguard Cuirass | epic | armor | 30 | 2139 / 2160 |
| `emberguard_gauntlets` | Emberguard Gauntlets | epic | armor | 30 | 2030 / 2160 |
| `skyreaver_griffon` | Skyreaver Griffon | epic | pet | 30 | 2095 / 2160 |
| `hollow_king_horns` | Horns of the Hollow King | epic | accessory | 28 | 1874 / 2016 |
| `wardens_brace` | Warden's Brace | epic | accessory | 28 | 1936 / 2016 |
| `dawnbreaker` | Dawnbreaker | legendary | weapon | 36 | 4277 / 4320 |
| `archon_lexicon_staff` | Archon's Lexicon | legendary | weapon | 36 | 4061 / 4320 |
| `ancestral_drake` | Ancestral Drake | legendary | pet | 38 | 4422 / 4560 |

## Hero variants

Data files in the format of `customheroes.lua` (`ForgeMods\heroes\<name>.lua`, numbers only: hp, mana, speed, damage, tdamage, thp, taken, regen, size, cooldown). `forgepack.lua` writes them (marked `pack = "forgepack"`, a file of the same name that is not ours is never touched) and removes exactly those again when the pack is switched off. **By default none is applied automatically**: choose one with `ch use fg_titan`. With the setting `auto_class` the four class variants carry their class and Custom heroes picks them for every hero of that class.

Power index (`contrib/packs/heroes-index.js`): effective health (hp / damage taken), damage, speed, mana, defense output, regeneration, cooldown and size with weights; 1.0 is an unmodified hero and every variant must land within 0.95 - 1.12. Like the item model it is a yardstick, not the game's.

| File | Name | Class | Index | Idea |
|---|---|---|---|---|
| `fg_bulwark` | Bulwark | Squire | 1.10 | Squire variant: tough, slow, steady regeneration. |
| `fg_stormcaller` | Stormcaller | Apprentice | 1.05 | Apprentice variant: big mana pool and fast ability cycling, fragile. |
| `fg_skirmisher` | Skirmisher | Huntress | 1.02 | Huntress variant: quick and small, hits a little harder. |
| `fg_windwalker` | Windwalker | Monk | 1.07 | Monk variant: fast, recovers health, short cooldowns. |
| `fg_siegewright` | Siegewright | (by hand) | 0.96 | Builder variant (choose with: ch use fg_siegewright): weak in melee, towers are much stronger. |
| `fg_titan` | Titan Heir | (by hand) | 1.10 | Giant variant (choose with: ch use fg_titan): huge, strong, slow, slow abilities. |

## What is not verified

* levels: only one wave each was played; tower placement, flying enemies, big enemies on the 2 cell bridges, the minimap picture and the forge / chest were not tried; the sky is black (no skybox) and the donor's wave numbering starts at 2;
* items: equipping them in the item box screen was not done, and only a few of the 30 were created (all use the same path); whether the stat values are sensible in play is open (the balancer scale only compares items with each other);
* hero variants: health, speed, size and mana were measured; damage, defense output, regeneration and cooldowns were not measured in combat.

## Level previews

<!-- GEN:THUMBS begin -->

### Archipelago (`DD_FG_Archipelago`)

490 cells, 4 spawn point(s), 12 waves. Command: `map DD_FG_Archipelago`

```
#######.............................#######
#######.............................#######
#######.............................#######
###S#############........##############S###
#################........##################
#######........##........##.........#######
#######........##........##.........#######
..##...........##........##................
..##...........##........##................
..##...........##........##................
..##...........##........##................
..##...........##........##................
..##...........##........##................
..##...........############................
..##............##########.................
..##............#######+##.................
..##............##########.................
..##............###P#C####.................
..##............##########.................
..##............##########.................
..##............##+#######.................
..##............##########.................
..##...........############................
..##...........##........##................
..##...........##........##................
..##...........##........##................
..##...........##........##................
..##...........##........##................
#######........##........##.........#######
#######........##........##.........#######
#######........##........##.........#######
###S#############........##############S###
#################........##################
#######.............................#######
#######.............................#######
```

### Duelling Circle (`DD_FG_Duel`)

100 cells, 2 spawn point(s), 8 waves. Command: `map DD_FG_Duel`

```
#S########
##########
##########
##########
##P#+##C##
##########
##########
##########
#S########
##########
```

### Four Roads (`DD_FG_FourRoads`)

400 cells, 4 spawn point(s), 10 waves. Command: `map DD_FG_FourRoads`

```
.....................######.....................
.....................###S##.....................
.....................######.....................
.....................######.....................
.....................######.....................
.....................######.....................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
...................##########...................
...................##########...................
######.............#######+##.............######
######################+#########################
##S#####################C#####################S#
################################################
######.............###+###+##.............######
######.............##P#######.............######
...................##########...................
...................##########...................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.......................###......................
.....................######.....................
.....................######.....................
.....................######.....................
.....................###S##.....................
.....................######.....................
.....................######.....................
```

### The Gauntlet (`DD_FG_Gauntlet`)

467 cells, 1 spawn point(s), 14 waves. Command: `map DD_FG_Gauntlet`

```
............########........##########........##########...............
............####+###........#####+####........#####+####.......########
######......########........##########........##########.......########
#######################################################################
##S############################################################P####C##
#######################################################################
######......########........##########........##########.......########
######......####+###........#####+####........#####+####.......########
............########........##########........##########.......########
............########........##########........##########...............
```

### Figure Eight (`DD_FG_Infinity`)

516 cells, 2 spawn point(s), 10 waves. Command: `map DD_FG_Infinity`

```
###############......................###############
#S#############......................###############
###############......................###############
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###........#####+........###.........###
###.........############################.........###
###.........##############C#############.........###
###.........#############+##############.........###
###.........###........#P####........###.........###
###.........###........######........###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###.........###......................###.........###
###############......................###############
###############......................#############S#
###############......................###############
```

### Stone Labyrinth (`DD_FG_Labyrinth`)

606 cells, 2 spawn point(s), 10 waves. Command: `map DD_FG_Labyrinth`

```
###########################
#########################S#
###########################
###.###.....###.........###
###############.###########
###############.###########
###############.###########
........###.....###.....###
#######.#######.###.#######
#######.#######.###.#######
#######.#######.###.#######
###.###.....###.###.###....
###.###########.###########
###.#########C#.###########
###.########P##.###########
###.........###.###.....###
###.###########.###.#######
###.###########.###.#######
###.###########.###.#######
###.###.........###.###.###
###.#######.###########.###
###.#######.###########.###
###.#######.###########.###
###.###.###.....###.###.###
###.###############.#######
#S#.###############.#######
###.###############.#######
```

### Open Field (`DD_FG_OpenField`)

576 cells, 4 spawn point(s), 10 waves. Command: `map DD_FG_OpenField`

```
S######################S
########################
########################
########################
############+###########
########################
######+##########+######
########################
########################
##############P#########
########################
############C###########
########################
########################
########################
########################
########################
######+##########+######
########################
############+###########
########################
########################
########################
S######################S
```

### Champions Pit (`DD_FG_Pit`)

996 cells, 2 spawn point(s), 15 waves. Command: `map DD_FG_Pit`

```
............######............
............###S##............
............######............
............######............
............######............
............######............
............######............
............######............
##############################
##############################
##############################
####+#####################+###
##############################
##############################
##############################
##############################
##############################
##############################
##############################
##############################
##############################
##############################
#########+###P#C#####+########
##############################
##############################
##############################
##############################
##############################
##############################
##############################
##############################
##############################
##############################
####+#####################+###
##############################
##############################
##############################
##############################
............######............
............######............
............######............
............######............
............######............
............###S##............
............######............
............######............
```

### The Ring (`DD_FG_Ring`)

448 cells, 4 spawn point(s), 12 waves. Command: `map DD_FG_Ring`

```
############################
#S########################S#
############################
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###.......########.......###
###.......##+###+#.......###
############################
############P#C#############
############################
###.......########.......###
###.......##+###+#.......###
###.......########.......###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
###..........###.........###
############################
#S########################S#
############################
```

### Snail Shell (`DD_FG_Snail`)

472 cells, 2 spawn point(s), 12 waves. Command: `map DD_FG_Snail`

```
############################
#S##########################
############################
###......................###
###......................###
###......................###
###...################...###
###...################...###
###...################...###
###...###..........###...###
###...###..........###...###
###...###..........###...###
###...###...#+##...###...###
###...######P#C#...###...###
###...##########...###...###
###...##########...###...###
###................###...###
###................###...###
###................###...###
######################...###
######################...###
######################...###
.........................###
.........................###
.........................###
############################
#S##########################
############################
```

<!-- GEN:THUMBS end -->
