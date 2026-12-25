# Astarray

[简体中文](README.md) | English

> 愿星光破开迷途。
> May starlight pierce the path astray.

Astarray is a multi-agent orchestration tool for long-running tasks. The public source repository provides the core, CLI, and Node.js SDK; the npm package `astarray` can include the CLI/TUI, but does not include the Web GUI or desktop app. The designed division of labor is: the primary Agent handles communication and overall planning, secondary Agents handle scheduling and project integration, tertiary Agents execute tasks, and a fourth level is delegated under control when necessary. Each concrete Agent is archived independently and collaborates through provenance-tagged messages and attachments.

## Optimization Goals

This project evolves continuously around the following core goals (see [`designtodo.txt`](./designtodo.txt) and the implementation plans for details):

1. **Increase cache effectiveness rather than merely raising the hit rate** — the point of caching is to reduce downstream cost in practice: duplicate-read suppression, read receipts, and bounded checks work together to ensure cache hits are neither wasted nor misleading.
2. **Reduce total call count and total token consumption** — direct control-plane dispatch of small tasks, compressing secondary reports into provenance-tagged summaries, not automatically merging cross-Agent attachments into long-term memory, and revisiting tool descriptions by revision all aim to eliminate repeated calls and redundant context.
3. **Increase concurrent call volume** — concurrency and scheduling are constrained only by queues, reclamation, and resources, with no product quota on the number of historical Agent instances; multiple Workers, independent feedback processes, and a mailbox mechanism support horizontal scaling.
4. **Multi-Agent communication architecture** — the primary Agent is decoupled from sub-Agents: the primary Agent can be reached at any time without interrupting ongoing tasks. Feedback processes run independently, and their reports are only written to the archive rather than automatically waking the primary Agent.
5. **Safety and determinism baseline** (constraints underpinning the goals above): local read-only ponder mode, local adjudication of sensitive operations, sensitive files forbidden to read in all modes, dual gates for installation, configurable permission modes, explicit completion control events and early-stop recovery, fact verification, and anti-self-reference / livelock protection.
6. **Deploy a solution once, then automate the same scenario for life** — distill verified solutions into reusable workflows that keep executing automatically within applicable conditions and valid authorization scope; re-validate when the scenario, permissions, or critical dependencies change, avoiding repeated planning and deployment.

Context optimization tracks more than the raw cache hit rate: it also measures the reusable token ratio, token savings rate of closed context, revisit rate of closed nodes, repeat revisit rate for the same revision, premature closure rate, and the downstream blast radius when delayed human acceptance is rejected.

## Installation and Quick Start

`package.json` declares **Node.js ≥20**. CI covers Node 20 and 22 on Linux (see `.github/workflows/ci-linux.yml`); the engine declaration does not mean every version and platform has been validated. Whether the package is published on the npm registry is subject to the registry's actual state; verify the version before using a same-named package from the registry. For development and debugging, running from source or from a locally packed tarball is recommended.

Phased acceptance records are in [Plan Status](PLAN_STATUS.md) (contains historical snapshots, not real-time status).

### Running from Source

If dependencies are already available, there is no need to reinstall them; `npm ci` installs dependencies, so confirm resources and installation authorization first.

~~~powershell
npm ci
npm run check
node dist/cli.js --help
node dist/cli.js run "验证本地任务流程" --mode assist --runtime mock --json
node dist/cli.js status --json
~~~

The public source repository does not contain the Web GUI or desktop UI source code (it does contain the CLI/TUI source). The npm package `astarray` can include the CLI/TUI, but does not include the Web GUI/desktop app; the `gui` subcommand in public builds explicitly reports that this build does not include the Web GUI and exits with a non-zero code.

### Packing and Isolated Verification

~~~powershell
npm pack
node scripts/verify-package.mjs ./astarray-0.1.0.tgz
node scripts/smoke-install.mjs
~~~

Use the actual filename produced by `npm pack`, and adjust it when the version changes. `prepack` runs `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run test:serial` in sequence. `scripts/smoke-install.mjs` invokes `npm install` inside an isolated directory under `.tmp/` to install the local tarball and its external runtime dependencies (commander, ink, react, zod, etc., without forcing `--offline`); confirm installation authorization and network/cache conditions before running it.

For global installation, use a verified local package after obtaining installation authorization:

~~~powershell
npm install -g ./astarray-0.1.0.tgz
astarray --help
~~~

## Provider Integration

The CLI enables the Provider runtime via `--runtime openai-compatible` (`--runtime` defaults to `mock`). The underlying protocol is selected with `--provider-protocol`, supporting `openai-compatible` (default), `anthropic-messages`, and `gemini-interactions`; unsupported protocols fail with an error rather than silently falling back. The SDK uses `runtime: "provider"` with an injected public `ProviderRuntimeRegistry`. This is protocol-level integration: it does not mean only one vendor is supported, nor that every compatible service has been validated.

For real calls, first configure a protected credential reference and confirm authorization for network access, the model, and costs:

~~~powershell
node dist/cli.js config provider credential-set --help
node dist/cli.js config provider register --help
node dist/cli.js run --help
~~~

Command template using a configured reference (replace the placeholder values):

~~~powershell
node dist/cli.js run "一个明确的小任务" --mode assist --runtime openai-compatible --provider-model "<model-id>" --provider-credential-reference "<reference-id>" --timeout-seconds 120
~~~

- Under `openai-compatible` and `anthropic-messages`, the endpoint is used verbatim as the full request URL (`gemini-interactions` builds the model streaming path according to its protocol). When you need to supply an endpoint explicitly, use `--provider-endpoint` and do not assume automatic path completion. With `--provider-credential-reference`, an explicit `--provider-endpoint` takes precedence over the credential's `baseUrl`; without a credential reference, you must explicitly supply both `--provider-endpoint` and `--provider-model`.
- The environment-variable entry point is `--provider-api-key-env <VAR_NAME>` (`run` reads `ASTARRAY_PROVIDER_API_KEY` by default when this flag is omitted). `config provider credential-set` instead reads JSON from standard input (with `referenceId`, `baseUrl`, and `apiKey` fields) to write a protected credential reference, keeping secrets out of command-line arguments. Never put secrets in prompts, command literals, logs, or commits; prefer protected credential references.
- `--timeout-seconds` controls the overall task timeout (in seconds); the per-Provider-request timeout is controlled by `--provider-request-timeout-seconds` (default 30 seconds), which may need to be raised for long tasks.
- Provider catalog registration and runtime resolution are separate: merely registering a Provider name does not automatically select a model or endpoint; runtime parameters still require an explicit model, endpoint, or valid credential reference.
- The supported scope of each Provider, model, and entry point is governed by its corresponding acceptance evidence; see phased records in [Plan Status](PLAN_STATUS.md).
- For initial acceptance of interactive collaboration, a TTY is recommended; verify the exact parameters on each authorization. Piped EOF, multiple adjudications, and retries still require their own evidence — never reuse stale input as a new authorization.
- Tool success, a model claiming completion, and a local task being `done` are distinct kinds of evidence; always check the artifacts and terminal state of the same run.

Local fake-servers consume no real model quota. Live scripts such as `verify:t07d-r2-04-live` require a TTY and explicit authorization flags and incur real costs; do not run them as ordinary offline checks.

## SDK and Mode Settings

The installed package exposes `AstarrayApplicationFacade`, Provider registration interfaces, and public types through `import … from "astarray"`. Consumers should not import repository-internal files. For usage of the public entry point, see the [SDK package-level consumption script](scripts/verify-sdk-default-path.mjs).

- `getRuntimeDiagnostics()` shows the actual runtime, feedback processes, and authorization ports; `getMetricsSnapshot()` provides basic metrics, not a full monitoring platform.
- `backupDeletionControlPort` and `installationUserPort` can be injected by the host; when interaction is required but a port or identity is missing, the application must not auto-approve.
- Identity can come from host context or be passed explicitly. A string by itself is not remote authentication; multi-user services must handle authentication in the host.
- Cross-session isolation and recovery of primary Agent identity should be verified against the deployment model; identity derived from a state directory is not a general-purpose multi-user identity scheme.
- Always close the application and reclaim child processes when finished; merely importing the package should not start background tasks.

Permission configuration uses `deny / ask / allow` and supports named custom permission groups; see `profile --help` and `session --help` for the specific entry points.

| Mode | Chinese name | Public usage |
|---|---|---|
| ponder | 思索模式 | Read-only analysis mode; no adjustable permission matrix |
| assist | 协同模式 | Adjudicated by an authorized superior or the user according to actual scope and settings; operations outside the project, external software, and operations of unknown scope require human confirmation |
| devolve | 放权模式 | Configurable permissions default to allow and can be changed per item to ask or deny; experimental features are not enabled automatically |

Before installing, check whether the resource already exists; installations inside the project with a verifiable scope can be approved by an authorized superior according to settings, whereas out-of-project or global environment changes still require per-instance user authorization. Separate installation switches, exact parameter binding, and pre-execution checks remain in effect; scope cannot be judged solely from the command's working directory.

## Status, Recovery, and Other Entry Points

The commands below use the installed `astarray`; in a source checkout, replace it with `node dist/cli.js`.

~~~powershell
astarray status --json
astarray doctor --json
astarray recover list --json
astarray recover show <mission-id> --json
astarray context --help
astarray summary --help
astarray guide --help
astarray profile --help
astarray session --help
astarray mcp serve --help
~~~

`recover resume <mission-id>` differs from adding `--execute`: the latter actually resumes the task only after reconciliation passes, so check the help and recovery results first. Ordinary `resume`, cancellation, and diagnostics also have command-specific side effects to confirm: for example, `doctor`'s default writability check temporarily creates and deletes a probe file in the target directory, so do not treat every `doctor` check as purely read-only.

JSON is for machine consumption; do not substitute some success word in the output for the exit code and task status. State is stored by default in `.astarray/` under the working directory and contains tasks, individual archives, configuration, and recovery data. **Do not delete the entire state directory as routine cleanup**; first confirm the history, backups, and tasks you need to keep, then use the applicable archive/cleanup procedure.

## Future Design and Tasks

The following are implementation plans, not commitments to already-delivered features; the existence of base modules does not mean an entire card has passed.

| Area | Task entry |
|---|---|
| Scoped permissions, accuracy switches, format reading, local Git preservation | [Incremental task cards](docs/tasks/archive/2026-09-16_INCREMENTAL_DESIGN_TASK_CARDS.md); some items already have subsequent implementation evidence |
| Communication experience aligned with model configuration | [LESSON-01](docs/tasks/LESSON01_MODEL_ALIGNED_COMMUNICATION_MEMORY_TASK_CARD.md) |
| Content-first reading, conversation settings, working hours, reliability audits | [Runtime usability and reliability task group](docs/tasks/2026-10-01_RUNTIME_USABILITY_AND_RELIABILITY_TASK_CARDS.md) |
| Performance, usage, error summaries, and diagnostics | [OBS-01](docs/tasks/OBS01_PERFORMANCE_USAGE_AND_DIAGNOSTICS_TASK_CARDS.md) |
| Three-slot default active instruction window, early-stop vs. clarification distinction, and primary Agent response deadline | [SMART-01](docs/tasks/archive/SMART01_INSTRUCTION_WINDOW_AND_MAIN_RESPONSIVENESS_TASK_CARD.md) |
| History timeline and tool-chain trace-back after resume | [HISTORY-01](docs/tasks/HISTORY01_LOCAL_RUN_HISTORY_AND_RESUME_VIEW_TASK_CARD.md) |
| Workflow folding, bounded exploration, and authorized periodic history grooming | [EXP-01](docs/tasks/EXP01_WORKFLOW_DISCOVERY_AND_HISTORY_MAINTENANCE_TASK_CARDS.md) |
| Embedded text/code micro-edit prototype | [WB-00](docs/tasks/archive/WB00_MICRO_EDIT_WORKBENCH_PROTOTYPE_TASK_CARD.md) |

Note: some links in the table point to archived task cards under `docs/tasks/archive/` and are provided for design and traceability reference only.

**All experimental features are off by default and can only be enabled explicitly by the user.** Enabling one does not enable others; the initial plan and major adjustments for periodic grooming both require authorization. Advanced media editing remains a future direction.

## Support Scope and Architecture

This project is under active development. Check the acceptance scope for the specific version, platform, and entry point; do not treat design goals as delivered capabilities.

- [Plan status and acceptance progress](PLAN_STATUS.md): phased checkpoints and open items (contains historical snapshots).
- [Agent orchestration and communication](docs/AGENT_COMMUNICATION_OVERVIEW.md): layered responsibilities, connection graph, and communication boundaries.
- [Historical capabilities and evidence records](docs/README_STATUS_ARCHIVE.md): phase notes moved out of the README, for traceability only.


## Development and Documentation Navigation

~~~powershell
npm run typecheck
npm run lint
npm run test
npm run test:coverage
npm run build
npm run check
npm run verify:security-coverage
~~~

`pretest` for `test` runs a build; `verify:security-coverage` reads `coverage/coverage-summary.json`, so run `test:coverage` first to generate the coverage report. Packaging acceptance is based on isolated installation of the local tarball. Confirm existing dependencies first; do not implicitly install new tools or trigger real services during checks.

- [Unified User Manual](docs/manual/README.md): User manual organized by tutorials, how-to guides, reference, and architecture & principles (verified against code on 2026-12-25).
- [Developer guide and engineering standards](docs/DEVELOPER_GUIDE.md): naming, collaboration, development commands, and delivery requirements.
- [Architecture outline](agent-main-architecture.md), [implementation plan](IMPLEMENTATION_PLAN.md), [status records](PLAN_STATUS.md).
- [Task index](docs/tasks/README.md), [product rollout](docs/tasks/PRODUCT_INTEGRATION_ROLLOUT.md).
- [Directory responsibilities and reorganization notes](ORGANIZATION.md).

For each checkpoint you pick up, write counterexamples before implementation and verification, and record remaining limitations. Protect parallel changes made by humans and other Agents; do not substitute historical completion records for acceptance of the current version.
