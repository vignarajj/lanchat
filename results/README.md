# Raw results

The measurements behind [docs/MEASUREMENTS.md](../docs/MEASUREMENTS.md) and the early reports in
[docs/history/](../docs/history): link tests across computers and phones (`gate*`, `mac-*`), load runs (`load-*`),
soaks (`soak-*`) and the phase acceptance runs. They are evidence, not inputs: nothing reads them except
`results/phase6-network-audit.json`, which `pnpm network:audit` rewrites. Addresses in them are private-network
addresses from the test setups.
