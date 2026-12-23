# Lanes of brief demo-20261215-1 (the export command)

## The plan
- **Lane E1** (worker, reviewer): the command and its tests.
- **Lane E2** (worker): the docs page.
- **Lane E3** (worker): the announcement.
- **Lane E4** (worker): the private one.

## Contract: lane E1
- Serves: 9
- The command and its tests.

## Contract: lane E2
- Serves: 9, 7
- The docs page.

## Contract: lane E3
- The announcement.

### Contract: lane E4
- Serves: 3

## Lane state
- 2026-12-15: Lane E1 started in `.worktrees/demo-20261215-1-export`, worker a1b2c3d4e5f60718a.
- 2026-12-15, 09:10: Lane E1 built; review running. Lane E2 waits for E1.
- 2026-12-15, 09:20: Lane E3 runs, worker c3c3c3c3c3c3c3c3c.
