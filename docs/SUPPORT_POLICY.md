# Versioned academic support policy

The initial policy is explicitly **unconfigured demonstration defaults, version 0**. No universal attendance requirement is assumed. A trusted active institution Administrator can publish version 1 and subsequent optimistic revisions. Students and Faculty can read the applicable policy, but cannot modify it.

| Setting | Demonstration default |
| --- | --- |
| Institutional attendance requirement | Not configured (null) |
| Attendance review threshold | 75% |
| Low weighted-performance threshold | 50% |
| Significant decline | 20 percentage points |
| Minimum attendance observations | 5 |
| Minimum graded results | 3 |
| Recent / preceding windows | 3 / 4 records |
| Repeated recent absences | 3; cannot exceed recent-window size |
| Minimum aggregate group size | 5 |
| Attendance / performance / completion weights | 0.35 / 0.45 / 0.20; must sum to 1 |
| Watch / elevated support / priority review boundaries | 20 / 45 / 70, inclusive |

Below watch is routine monitoring. Insufficient evidence always takes precedence over an overall numerical category. Signals remain evidence-linked and advisory. Goals and private faculty text never enter the institutional index. None of these thresholds is represented as scientifically calibrated.

The administrator form validates thresholds, integer minimums/window sizes, ordered category boundaries and weights. Saving requires confirmation, the current expected version and a durable operation ID. Firestore stores the current policy, immutable version records and immutable safe audit metadata; production credentials and authorization are unchanged. A policy change invalidates source fingerprints without issuing unbounded institution-wide recomputation or polling.

New snapshots retain their actual policy definition as well as policy/engine versions and source provenance. Historical version 0 references the corresponding engine's demonstration defaults. Student and Faculty views explain each threshold beside the observed metric and show missing evidence explicitly.

Administrator category counts below the configured group size are suppressed. The current distribution uses a bounded saved-evidence sample and explicitly does not certify that every student's source evidence has been reconciled. Live institution-wide support freshness, departmental cohort analyses and a durable background reconciliation service remain future completion work within Phase 03 acceptance.
