# API: objects, calls and handles

What you get back from `forge.all`, `forge.find`, `call:self()` and property reads, and what you can do with it. Each method has a tested example (see [how the examples are tested](api-forge.md)). The `forge.*` functions are on [API: the forge table](api-forge.md).

## Game objects

A **game object** is a handle to one object in the running game. It is a Lua userdata: it prints as `ClassName'path'`, two handles to the same object are `==`, and it works as a table key. **A handle stops working when the game destroys the object** (a level change destroys most of them): using it then raises `this object no longer exists in the game`. Remember handles only as long as you can check them with `pcall(function() return obj:path() end)`.

Property names are matched **ignoring case**; `"Name[2]"` reads or writes slot 2 of a fixed array (counting from 0). An unknown name raises `no property "Name" here`; an index outside the array raises `index N out of range (0 to M)`.

Value kinds (both directions):

| Game type | Lua value |
|---|---|
| int, byte, enum | integer (an enum is its number) |
| float | number |
| bool | `true` / `false` |
| name | text (when setting: the game must already know that name, else `the game has no name "x"`) |
| text (string) | text (when setting, the text is copied into engine memory and never freed: do not write text every frame) |
| object, class, interface | a game object, or `nil` (setting checks the class: `this property takes a X`) |
| `Vector` | `{ x, y, z }` |
| `Rotator` | `{ pitch, yaw, roll }`, integers, 65536 units to a full turn (`yaw * math.pi / 32768` is radians) |
| `LinearColor` | `{ r, g, b, a }` floats from 0 to 1 |
| other struct | with `Structs=1` a live [struct handle](#struct-handles); without it reading gives `nil` and writing raises `X values cannot be set yet` |
| list | **reading with `obj:get` gives the item count**; use `obj:list` (a copy) or `obj:array` (a live handle) for the items |

### obj:get(name)

Read a property (see the table). `Controller`, `Pawn`, `Location`, `Health`, `WaveNumber`... are names the bundled mods use in the game; find others with `forge.describe`. Raises for an unknown name or a dead object.

Examples: [Log every wave](cookbook.md#log-every-wave) (`cookbook/wave-log.lua`); [Telling game objects apart](cookbook.md#telling-game-objects-apart) (`cookbook/who-is-who.lua`); [Show hero information](cookbook.md#show-hero-information) (`cookbook/hero-info.lua`).

### obj:set(name, value)

Write a property of the same kinds. An int, byte or enum property needs an integer (`2.5` raises `number has no integer representation`); a float takes any number; a bool takes anything and stores whether it is true. A struct property (with `Structs=1`) takes a table of members or another handle of the same struct type; a `Vector` takes `{x=, y=, z=}`. Raises for a wrong type, an unknown name, a name the game does not know and a dead object. The game may write the value again later (many values are recomputed from the hero's stats: the examples put them back after `DunDefPlayer.UpdateStats`).

Examples: [Scale the health of new enemies](cookbook.md#scale-the-health-of-new-enemies) (`cookbook/enemy-health-scale.lua`); [Big and small enemies](cookbook.md#big-and-small-enemies) (`cookbook/big-enemies.lua`); [A larger mana pool from the menu](cookbook.md#a-larger-mana-pool-from-the-menu) (`cookbook/mana-pool.lua`).

### obj:list(name)

The items of a list property as a Lua table (a copy). Without `Structs=1` only lists of simple values work; with it, items that are structs come as plain table copies. Raises `not a list` for another property.

Example: [Read wave entries with list and struct handles](cookbook.md#read-wave-entries-with-list-and-struct-handles) (`cookbook/wave-entry-lists.lua`).

### obj:array(name)

A **live list handle** (needs `Structs=1`, else it raises `struct and list access is switched off...`). See [list handles](#list-handles).

Examples: [Read wave entries with list and struct handles](cookbook.md#read-wave-entries-with-list-and-struct-handles) (`cookbook/wave-entry-lists.lua`); [Change a game list (every list method)](cookbook.md#change-a-game-list-every-list-method) (`cookbook/list-edit.lua`).

### obj:struct(name)

A **live struct handle** for a struct property (needs `Structs=1`); also for `Vector`, `Rotator` and `LinearColor`, whose members are `X Y Z`, `Pitch Yaw Roll` and `R G B A`. Raises `X is not a struct` for another property.

Example: [Copies and live handles of a struct](cookbook.md#copies-and-live-handles-of-a-struct) (`cookbook/struct-handles.lua`).

### obj:isA(class)

`true` when the object is of that class or a subclass (case-insensitive). `pawn:isA("Pawn")`, `enemy:isA("DunDefEnemy")`.

### obj:name(), obj:class(), obj:path()

The object's short name, the name of its class and its full path (usable with `forge.find`). **Do not use the path as an identity**: every player controller, pawn or enemy of one class has the same path in a multiplayer game or a wave.

### obj:id()

The object's address as an integer: unique while the object lives, so it is the right table key for "this enemy" or "this player". It can be reused by another object after the first one died: clear your tables on a new level (`DunDefGameReplicationInfo.PostBeginPlay`).

Example: [Telling game objects apart](cookbook.md#telling-game-objects-apart) (`cookbook/who-is-who.lua`).

## Call objects inside a hook

The `call` argument of the function given to `forge.hook` or `forge.after`. It is valid **only while that function runs**; keeping it for a timer raises `a call can only be used inside its hook`. Arguments are addressed by the game function's **parameter names** (`DamageAmount`, `Canvas`, `Key`, `theFinalWaveNumber`...); `forge.describe` lists them.

### call:get(arg)

Read an argument. A struct argument comes as a table copy. Raises for an unknown name.

### call:set(arg, value)

Change an argument. In a `forge.hook` (before) the game then uses the new value; in a `forge.after` it changes nothing the game uses.

Examples: [Minimum damage on enemies](cookbook.md#minimum-damage-on-enemies) (`cookbook/damage-floor.lua`); [Change the number of waves](cookbook.md#change-the-number-of-waves) (`cookbook/final-wave.lua`).

### call:list(arg)

A copy of a **list argument** as a Lua table (needs `Structs=1`). Raises `not a list` for another argument.

Example: [Read a list argument of a hook](cookbook.md#read-a-list-argument-of-a-hook) (`cookbook/argument-lists.lua`).

### call:block(result?)

Stop the original function from running (a `forge.hook` only). A boolean or number `result` is returned to the caller: **key events need `call:block(true)`**, a plain `call:block()` is not enough. Blocking a function whose result matters can break the game: block only what you tested.

Example: [Swallow a key press](cookbook.md#swallow-a-key-press) (`cookbook/swallow-key.lua`).

### call:self()

The object the function runs on (the `DunDefEnemy` that took damage, the game info that began a phase).

### call:name()

`"Class.Function"` of the hooked function (the class that owns the function, which can be a parent of the object's class).

Example: [Log every wave](cookbook.md#log-every-wave) (`cookbook/wave-log.lua`).

## Struct handles

Live handles into game memory; switch on with `Structs=1` under `[Forge]` in `forge.ini` (then `forge reload`). A handle is as good as the object it came from and dies with it. Members are addressed by name, also as fields: `s.Health` is `s:get("Health")`, `s.Health = 5` is `s:set("Health", 5)`. Methods win over members of the same name.

### s:get(member)

A member value; a struct or list member comes back as a handle. Raises for an unknown member.

### s:set(member, value)

Write a member; a table or another handle of the same struct type is copied in. Everything is checked first: a bad value changes nothing.

### s:members() and s:list()

The member names in memory order (the two are the same).

### s:array(member) and s:struct(member)

A list handle for a list member, or a struct handle for a struct member. Raises `X is not a list` / `X is not a struct` for another kind of member.

Examples: [Read wave entries with list and struct handles](cookbook.md#read-wave-entries-with-list-and-struct-handles) (`cookbook/wave-entry-lists.lua`); [Copies and live handles of a struct](cookbook.md#copies-and-live-handles-of-a-struct) (`cookbook/struct-handles.lua`).

## List handles

`#list` and `list:len()` are the item count; `list[i]` is item `i` (1-based, `nil` outside the list) and `list[i] = value` replaces it. Items are values, objects or struct handles. The write operations change live game memory: they are experimental and **not verified in the game**; the game's own lists are normally read only (`list-edit.lua` restores what it changes).

### list:len()

Item count.

### list:get(i)

Item `i`, 1-based. **Raises** outside the list (`list[i]` returns `nil` instead).

### list:set(i, value)

Replace item `i`.

### list:add(value?)

Append an item and return its index. For struct lists the value is optional (a zeroed item).

### list:insert(i, value)

Insert before item `i`.

### list:remove(i, count?)

Delete `count` items (default 1) starting at `i`. Removed items are not freed.

### list:clear()

Remove every item. This empties the game's list: there is no safe list to demonstrate it on, so it has no example (the test lists it as the one function not executed). Only call it on a list your own mod filled.

### list:resize(n)

Grow (new items are zeroed) or cut to `n` items.

### list:list()

A Lua table of the items (struct items as handles).

Examples: [Read wave entries with list and struct handles](cookbook.md#read-wave-entries-with-list-and-struct-handles) (`cookbook/wave-entry-lists.lua`); [Change a game list (every list method)](cookbook.md#change-a-game-list-every-list-method) (`cookbook/list-edit.lua`).

> **Memory.** Text and removed list items are not freed by the loader; do not write lists or text every frame.
