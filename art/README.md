# Icons

The glossy icons on the site (`web/src/assets/3d/*.webp`) are 3D models
written as code in [render.py](render.py) and rendered with Blender's Python
module (`bpy`) and Cycles. Nothing is downloaded or traced: every model is
built from curves, extruded profiles, bevelled boxes, discs, tori and
spheres, lit by six soft area lights on a transparent background. Each render
is 512 px, cropped to a square with a 4% margin, and saved as a 256 px WebP.

| Icon | Where | What it shows |
|---|---|---|
| `vault` | Treasury graph | The vault in the hub |
| `planet` | Treasury graph, owner cards | The yield venue |
| `coins`, `plane`, `robot` | Treasury graph | Customers, payees, movers |
| `graph`, `chart` | Treasury graph | The graph itself, the books over time |
| `shield`, `orbit`, `key` | Overview stats | Laws, landings, owner keys |
| `mandate`, `calendar`, `invoice`, `guardian`, `passkey` | Owner cards | What the owner does |
| `stop`, `comet`, `antenna`, `bolt`, `clock`, `logo` | Sections and events | Refusals, flights, receipts, the breaker, payouts due, the mark |

## Render them again

`bpy` 4.5 needs Python 3.11.

```sh
python3.11 -m venv .venv-art
.venv-art/bin/pip install bpy==4.5.3 pillow
.venv-art/bin/python art/render.py                 # every icon (a few minutes on 2 cores)
.venv-art/bin/python art/render.py vault coins     # only these
.venv-art/bin/python art/render.py --proof         # fast 220 px proofs in art/.proofs
```

`art/.proofs` is ignored by git.
