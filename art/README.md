# Icons

The glossy icons on the site (`web/src/assets/3d/*.webp`) are 3D models
written as code in [render.py](render.py) and rendered with Blender's Python
module (`bpy`) and Cycles. Nothing is downloaded or traced: every model is
built from curves, extruded profiles, bevelled boxes, discs, tori and
spheres, lit by six soft area lights on a transparent background. Each render
is 512 px, cropped to a square with a 4% margin, and saved as a 256 px WebP
(720 px for `hub`, the largest on the site).

| Icon | Where | What it shows |
|---|---|---|
| `tin`, `trophy`, `vault` | A treasury's folder, page and switcher | What it is for: chipping in, prizes, shared cash |
| `people`, `coins`, `plane` | Landing page, overview, activity | Those who put in, money in, money paid out |
| `hub`, `world-*` | Everywhere a network is shown (`World.tsx`) | Stellar as a safe, and a planet for each other network, with a plate for its mark |
| `planet` | The same | The yield venue |
| `dollar`, `magnet` | Landing page, payments, challenge | A unit of USDC; an attacker pulling at it |
| `robot`, `orbit`, `comet`, `bolt`, `antenna` | Networks, activity, docs | Helpers, arrivals, transfers, a stopped route, reports |
| `graph`, `chart` | Networks, docs | The treasury graph, the books over time |
| `mandate`, `calendar`, `guardian`, `passkey`, `key`, `shield`, `invoice`, `clock`, `stop` | People, payouts, activity, docs | The rules, a dated payout, the keys, the laws, a payment asked for, waiting, a refusal |
| `logo` | Activity | Any other event |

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

After replacing any of the renders, run `.venv-art/bin/python art/thumbnails.py`
with Pillow. The site offers these smaller versions in `3d/small/` alongside
the originals. The browser chooses by display size and pixel density.
