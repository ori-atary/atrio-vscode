# Lanes of brief demo-20261222-1

### Contract: lane Read1 (class high)
- Serves: 7, 9
- May touch: the export.

### Contract: lane Read2
- May touch: the tests. Serves: 7 is not said at the head.

### Contract: lane Read3
- Serves: 7

## Lane states

- 2026-12-23 09:00 UTC Lane Read1 runs again, worker a1b2c3d4e5f60718b.
- 2026-12-23 08:50 UTC Lanes Read1 and Read3 wait for worker a1b2c3d4e5f600000.
- 2026-12-23 08:40 UTC The brief is taken, worker a1b2c3d4e5f611111.
- 2026-12-23 08:29 UTC Lane Read1 runs, worker a1b2c3d4e5f60718a.
- 2026-12-23 08:20 UTC Read3: worker `a9999999999999999` started.
- 2026-12-23 08:10 UTC Lane Spare runs, worker a7777777777777777; its worker is new.
