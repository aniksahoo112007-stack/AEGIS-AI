# Phase 04 allowlisted tools

All definitions live in backend/src/agents/tools.ts. Each has a strict Zod input/output schema, description, role permissions, authenticated academic scope, declared effect and 2-second execution timeout. The controlled graph chooses tools; clients and Gemini cannot name arbitrary executable tools. Unknown names, additional ownership fields and unauthorized roles fail closed. Reauthorization precedes each execution, inside the total workflow deadline.

| Tool | Permitted roles | Effect / result |
| --- | --- | --- |
| getStudentAcademicEvidence | Student, Faculty | Read compact authorized metric groups and source references |
| getAcademicDigitalTwin | Student, Faculty | Read the current deterministic scoped Twin |
| getSubjectPerformance | Student, Faculty | Read only the authorized selected subject set |
| getAttendanceHistory | Student, Faculty | Read bounded attendance evidence |
| getAssessmentHistory | Student, Faculty | Read bounded recorded marks history |
| getAvailableTopicEvidence | Student, Faculty | Read supported topic evidence; missing data does not prove a gap |
| getSupportObservations | Student, Faculty | Read evidence-linked advisory signals |
| calculateAttendanceRecovery | Student, Faculty | Calculate from official counts and user-supplied hypothetical target/classes/commitment |
| calculatePerformanceScenario | Student, Faculty | Calculate weighted points after one hypothetical assessment |
| createRecoveryPlanProposal | Student | Validate a voluntary draft, persisted only in the fenced final transaction |
| createInterventionProposal | Faculty | Validate an advisory support draft for authorized review |
| createPracticeAssessmentDraft | Student | Validate non-official questions and backend-private answers/rubrics |
| getPracticeEvaluationEvidence | Student | Read the submitting owner's private rubric/response, only in practice evaluation |

Tool inputs never accept an institution or owner override. Faculty selection is validated against current classroom/subject assignment and Student enrollment. Evidence readers are bounded by the existing Phase 03 evidence window; incompleteness remains visible. No tool edits official records, executes code/SQL/shell commands, fetches arbitrary URLs, sends mail or creates calendar events. A proposal's acceptance/approval records an advisory review decision only.

Provider evidence references use aliases e001... and subject aliases s001.... The backend maps them to actual authorized source identifiers for the evidence inspector. Every material finding/task must cite a supplied group. Unknown/nested references and empty material citations are rejected. These checks prove reference membership, not that arbitrary language is a mathematically or educationally correct interpretation; human review remains necessary.
