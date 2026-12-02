# Nonogram Solver

[![make.fun](https://img.shields.io/badge/make.fun-nonogram--solver--01--run--20261202-blue)](https://make.fun)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](https://nodejs.org)

A deterministic nonogram solver written for the make.fun
`nonogram-solver-01-run-20261202` bounty. One run answers all 10 puzzles of
a set within a 60-second wall budget, and two runs on the same input produce
byte-identical output.

## Approach

1. **Exact line solving.** Every row and column is solved on its own by
   forward/backward dynamic programming over its block clues, repeated to a
   fixed point. For each cell the solver decides whether it can be filled and
   whether it can be empty in some placement consistent with the clues.
2. **Probing.** Each still-unknown cell is tried both ways on a copy; a
   contradiction forces the opposite value in the real grid.
3. **Depth-first search.** Branches on an unknown cell of the most
   constrained row, filled first, with propagation at every node.

Search is budgeted by a **work counter** (dynamic-programming cells
evaluated), never by the wall clock — so the program is fully deterministic:
no `Date.now`, no `Math.random`, no environment-dependent behaviour. If a
puzzle exhausts its share of the work budget, the solver still writes a grid
in the required format so the instance stays answered.

## Usage

```
node main.ts
```

Reads `/input/i001..i010/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), creating the output
directories. Only Node built-ins are used; nothing to install.

## License

MIT — see [LICENSE](LICENSE).
