/**
 * 门面装配中心（2026-12-30，从 public-sdk.ts 集中迁出）。
 *
 * 44 个既有子门面中，除 verification / preservation / accuracy（其 toPublicError 映射互不相同，留在门面内）外的
 * 41 个子门面的懒加载工厂集中在此；FacetAssemblyHost 为这些子门面 host 接口的交集，由门面一次性提供统一宿主对象。
 * 行为与原先逐厂懒加载一致（首次调用时实例化，之后复用）。
 */
import { AgentDirectFacet } from "./agent-direct-facet.js";
import { AgentMemoryFacet } from "./agent-memory-facet.js";
import { AuthoritativeResultFacet } from "./authoritative-result-facet.js";
import { ClarificationFacet } from "./clarification-facet.js";
import { CollaborationFacet } from "./collaboration-facet.js";
import { CompletionSummaryFacet } from "./completion-summary-facet.js";
import { ContextFacet } from "./context-facet.js";
import { ConversationFacet } from "./conversation-facet.js";
import { CrossProjectFacet } from "./cross-project-facet.js";
import { DecisionFacet } from "./decision-facet.js";
import { DispatchFacet } from "./dispatch-facet.js";
import { EnvironmentFacet } from "./environment-facet.js";
import { EscalationFacet } from "./escalation-facet.js";
import { ExplicitCommandFacet } from "./explicit-command-facet.js";
import { GoalFacet } from "./goal-facet.js";
import { GuidanceFacet } from "./guidance-facet.js";
import { GuidanceRecordFacet } from "./guidance-record-facet.js";
import { InboxFacet } from "./inbox-facet.js";
import { IngressFacet } from "./ingress-facet.js";
import { InstructionFacet } from "./instruction-facet.js";
import { LongRunReportFacet } from "./long-run-report-facet.js";
import { MainAgentFacet } from "./main-agent-facet.js";
import { MissionFacet } from "./mission-facet.js";
import { MissionTaskFacet } from "./mission-task-facet.js";
import { OpsFacet } from "./ops-facet.js";
import { PendingItemsFacet } from "./pending-items-facet.js";
import { PermissionAskFacet } from "./permission-ask-facet.js";
import { PermissionFacet } from "./permission-facet.js";
import { ProcessExecutionFacet } from "./process-execution-facet.js";
import { ProjectLocationFacet } from "./project-location-facet.js";
import { RecoveryFacet } from "./recovery-facet.js";
import { RuntimeDiagnosticsFacet } from "./runtime-diagnostics-facet.js";
import { ScopeAuthorizationFacet } from "./scope-authorization-facet.js";
import { ScopedPermissionFacet } from "./scoped-permission-facet.js";
import { ScopedSettingsFacet } from "./scoped-settings-facet.js";
import { SettingsFacet } from "./settings-facet.js";
import { ShutdownFacet } from "./shutdown-facet.js";
import { SubmissionFacet } from "./submission-facet.js";
import { SummaryFacet } from "./summary-facet.js";
import { ToolPackageFacet } from "./tool-package-facet.js";
import { WebSearchFacet } from "./web-search-facet.js";

import type { AgentDirectFacetHost } from "./agent-direct-facet.js";
import type { AgentMemoryFacetHost } from "./agent-memory-facet.js";
import type { AuthoritativeResultFacetHost } from "./authoritative-result-facet.js";
import type { ClarificationFacetHost } from "./clarification-facet.js";
import type { CollaborationFacetHost } from "./collaboration-facet.js";
import type { CompletionSummaryFacetHost } from "./completion-summary-facet.js";
import type { ContextFacetHost } from "./context-facet.js";
import type { ConversationFacetHost } from "./conversation-facet.js";
import type { CrossProjectFacetHost } from "./cross-project-facet.js";
import type { DecisionFacetHost } from "./decision-facet.js";
import type { DispatchFacetHost } from "./dispatch-facet.js";
import type { EnvironmentFacetHost } from "./environment-facet.js";
import type { EscalationFacetHost } from "./escalation-facet.js";
import type { ExplicitCommandFacetHost } from "./explicit-command-facet.js";
import type { GoalFacetHost } from "./goal-facet.js";
import type { GuidanceFacetHost } from "./guidance-facet.js";
import type { GuidanceRecordFacetHost } from "./guidance-record-facet.js";
import type { InboxFacetHost } from "./inbox-facet.js";
import type { IngressFacetHost } from "./ingress-facet.js";
import type { InstructionFacetHost } from "./instruction-facet.js";
import type { LongRunReportFacetHost } from "./long-run-report-facet.js";
import type { MainAgentFacetHost } from "./main-agent-facet.js";
import type { MissionFacetHost } from "./mission-facet.js";
import type { MissionTaskFacetHost } from "./mission-task-facet.js";
import type { OpsFacetHost } from "./ops-facet.js";
import type { PendingItemsFacetHost } from "./pending-items-facet.js";
import type { PermissionAskFacetHost } from "./permission-ask-facet.js";
import type { PermissionFacetHost } from "./permission-facet.js";
import type { ProcessExecutionFacetHost } from "./process-execution-facet.js";
import type { ProjectLocationFacetHost } from "./project-location-facet.js";
import type { RecoveryFacetHost } from "./recovery-facet.js";
import type { RuntimeDiagnosticsFacetHost } from "./runtime-diagnostics-facet.js";
import type { ScopeAuthorizationFacetHost } from "./scope-authorization-facet.js";
import type { ScopedPermissionFacetHost } from "./scoped-permission-facet.js";
import type { ScopedSettingsFacetHost } from "./scoped-settings-facet.js";
import type { SettingsFacetHost } from "./settings-facet.js";
import type { ShutdownFacetHost } from "./shutdown-facet.js";
import type { SubmissionFacetHost } from "./submission-facet.js";
import type { SummaryFacetHost } from "./summary-facet.js";
import type { ToolPackageFacetHost } from "./tool-package-facet.js";
import type { WebSearchFacetHost } from "./web-search-facet.js";

import { TaskStatusMonitorFacet } from "./task-status-monitor-facet.js";
import type { TaskStatusMonitorFacetHost } from "./task-status-monitor-facet.js";

import { InstructionWindowDispatchFacet } from "./instruction-window-dispatch-facet.js";
import type { InstructionWindowDispatchFacetHost } from "./instruction-window-dispatch-facet.js";

import { MissionSubmissionFacet } from "./mission-submission-facet.js";
import type { MissionSubmissionFacetHost } from "./mission-submission-facet.js";

import { MissionHistoryFacet } from "./mission-history-facet.js";
import type { MissionHistoryFacetHost } from "./mission-history-facet.js";
import { WorkspaceRootFacet } from "./workspace-root-facet.js";
import type { WorkspaceRootFacetHost } from "./workspace-root-facet.js";

import { AgentProfileFacet } from "./agent-profile-facet.js";
import type { AgentProfileFacetHost } from "./agent-profile-facet.js";

import { ControllerForwardingFacet } from "./controller-forwarding-facet.js";
import type { ControllerForwardingFacetHost } from "./controller-forwarding-facet.js";
import { MissionControlFacet } from "./mission-control-facet.js";
import type { MissionControlFacetHost } from "./mission-control-facet.js";

export type FacetAssemblyHost = AgentDirectFacetHost & AgentMemoryFacetHost & AuthoritativeResultFacetHost & ClarificationFacetHost & CollaborationFacetHost & CompletionSummaryFacetHost & ContextFacetHost & ConversationFacetHost & CrossProjectFacetHost & DecisionFacetHost & DispatchFacetHost & EnvironmentFacetHost & EscalationFacetHost & ExplicitCommandFacetHost & GoalFacetHost & GuidanceFacetHost & GuidanceRecordFacetHost & InboxFacetHost & IngressFacetHost & InstructionFacetHost & LongRunReportFacetHost & MainAgentFacetHost & MissionFacetHost & MissionTaskFacetHost & OpsFacetHost & PendingItemsFacetHost & PermissionAskFacetHost & PermissionFacetHost & ProcessExecutionFacetHost & ProjectLocationFacetHost & RecoveryFacetHost & RuntimeDiagnosticsFacetHost & ScopeAuthorizationFacetHost & ScopedPermissionFacetHost & ScopedSettingsFacetHost & SettingsFacetHost & ShutdownFacetHost & SubmissionFacetHost & SummaryFacetHost & ToolPackageFacetHost & WebSearchFacetHost & TaskStatusMonitorFacetHost & InstructionWindowDispatchFacetHost & MissionSubmissionFacetHost & MissionHistoryFacetHost & WorkspaceRootFacetHost & AgentProfileFacetHost & ControllerForwardingFacetHost & MissionControlFacetHost;

export class FacetAssembly {
  constructor(private readonly host: FacetAssemblyHost) {}

  private permissionFacetInstance: PermissionFacet | null = null;
  createPermissionFacet(): PermissionFacet {
    if (this.permissionFacetInstance === null) {
      this.permissionFacetInstance = new PermissionFacet(this.host);
    }
    return this.permissionFacetInstance;
  }

  private opsFacetInstance: OpsFacet | null = null;
  createOpsFacet(): OpsFacet {
    if (this.opsFacetInstance === null) {
      this.opsFacetInstance = new OpsFacet(this.host);
    }
    return this.opsFacetInstance;
  }

  private goalFacetInstance: GoalFacet | null = null;
  createGoalFacet(): GoalFacet {
    if (this.goalFacetInstance === null) {
      this.goalFacetInstance = new GoalFacet(this.host);
    }
    return this.goalFacetInstance;
  }

  private contextFacetInstance: ContextFacet | null = null;
  createContextFacet(): ContextFacet {
    if (this.contextFacetInstance === null) {
      this.contextFacetInstance = new ContextFacet(this.host);
    }
    return this.contextFacetInstance;
  }

  private crossProjectFacetInstance: CrossProjectFacet | null = null;
  createCrossProjectFacet(): CrossProjectFacet {
    if (this.crossProjectFacetInstance === null) {
      this.crossProjectFacetInstance = new CrossProjectFacet(this.host);
    }
    return this.crossProjectFacetInstance;
  }

  private processExecutionFacetInstance: ProcessExecutionFacet | null = null;
  createProcessExecutionFacet(): ProcessExecutionFacet {
    if (this.processExecutionFacetInstance === null) {
      this.processExecutionFacetInstance = new ProcessExecutionFacet(this.host);
    }
    return this.processExecutionFacetInstance;
  }

  private escalationFacetInstance: EscalationFacet | null = null;
  createEscalationFacet(): EscalationFacet {
    if (this.escalationFacetInstance === null) {
      this.escalationFacetInstance = new EscalationFacet(this.host);
    }
    return this.escalationFacetInstance;
  }

  private decisionFacetInstance: DecisionFacet | null = null;
  createDecisionFacet(): DecisionFacet {
    if (this.decisionFacetInstance === null) {
      this.decisionFacetInstance = new DecisionFacet(this.host);
    }
    return this.decisionFacetInstance;
  }

  private projectLocationFacetInstance: ProjectLocationFacet | null = null;
  createProjectLocationFacet(): ProjectLocationFacet {
    if (this.projectLocationFacetInstance === null) {
      this.projectLocationFacetInstance = new ProjectLocationFacet(this.host);
    }
    return this.projectLocationFacetInstance;
  }

  private scopeAuthorizationFacetInstance: ScopeAuthorizationFacet | null = null;
  createScopeAuthorizationFacet(): ScopeAuthorizationFacet {
    if (this.scopeAuthorizationFacetInstance === null) {
      this.scopeAuthorizationFacetInstance = new ScopeAuthorizationFacet(this.host);
    }
    return this.scopeAuthorizationFacetInstance;
  }

  private scopedSettingsFacetInstance: ScopedSettingsFacet | null = null;
  createScopedSettingsFacet(): ScopedSettingsFacet {
    if (this.scopedSettingsFacetInstance === null) {
      this.scopedSettingsFacetInstance = new ScopedSettingsFacet(this.host);
    }
    return this.scopedSettingsFacetInstance;
  }

  private webSearchFacetInstance: WebSearchFacet | null = null;
  createWebSearchFacet(): WebSearchFacet {
    if (this.webSearchFacetInstance === null) {
      this.webSearchFacetInstance = new WebSearchFacet(this.host);
    }
    return this.webSearchFacetInstance;
  }

  private runtimeDiagnosticsFacetInstance: RuntimeDiagnosticsFacet | null = null;
  createRuntimeDiagnosticsFacet(): RuntimeDiagnosticsFacet {
    if (this.runtimeDiagnosticsFacetInstance === null) {
      this.runtimeDiagnosticsFacetInstance = new RuntimeDiagnosticsFacet(this.host);
    }
    return this.runtimeDiagnosticsFacetInstance;
  }

  private shutdownFacetInstance: ShutdownFacet | null = null;
  createShutdownFacet(): ShutdownFacet {
    if (this.shutdownFacetInstance === null) {
      this.shutdownFacetInstance = new ShutdownFacet(this.host);
    }
    return this.shutdownFacetInstance;
  }

  private missionTaskFacetInstance: MissionTaskFacet | null = null;
  createMissionTaskFacet(): MissionTaskFacet {
    if (this.missionTaskFacetInstance === null) {
      this.missionTaskFacetInstance = new MissionTaskFacet(this.host);
    }
    return this.missionTaskFacetInstance;
  }

  private toolPackageFacetInstance: ToolPackageFacet | null = null;
  createToolPackageFacet(): ToolPackageFacet {
    if (this.toolPackageFacetInstance === null) {
      this.toolPackageFacetInstance = new ToolPackageFacet(this.host);
    }
    return this.toolPackageFacetInstance;
  }

  private authoritativeResultFacetInstance: AuthoritativeResultFacet | null = null;
  createAuthoritativeResultFacet(): AuthoritativeResultFacet {
    if (this.authoritativeResultFacetInstance === null) {
      this.authoritativeResultFacetInstance = new AuthoritativeResultFacet(this.host);
    }
    return this.authoritativeResultFacetInstance;
  }

  private agentMemoryFacetInstance: AgentMemoryFacet | null = null;
  createAgentMemoryFacet(): AgentMemoryFacet {
    if (this.agentMemoryFacetInstance === null) {
      this.agentMemoryFacetInstance = new AgentMemoryFacet(this.host);
    }
    return this.agentMemoryFacetInstance;
  }

  private pendingItemsFacetInstance: PendingItemsFacet | null = null;
  createPendingItemsFacet(): PendingItemsFacet {
    if (this.pendingItemsFacetInstance === null) {
      this.pendingItemsFacetInstance = new PendingItemsFacet(this.host);
    }
    return this.pendingItemsFacetInstance;
  }

  private ingressFacetInstance: IngressFacet | null = null;
  createIngressFacet(): IngressFacet {
    if (this.ingressFacetInstance === null) {
      this.ingressFacetInstance = new IngressFacet(this.host);
    }
    return this.ingressFacetInstance;
  }

  private agentDirectFacetInstance: AgentDirectFacet | null = null;
  createAgentDirectFacet(): AgentDirectFacet {
    if (this.agentDirectFacetInstance === null) {
      this.agentDirectFacetInstance = new AgentDirectFacet(this.host);
    }
    return this.agentDirectFacetInstance;
  }

  private guidanceRecordFacetInstance: GuidanceRecordFacet | null = null;
  createGuidanceRecordFacet(): GuidanceRecordFacet {
    if (this.guidanceRecordFacetInstance === null) {
      this.guidanceRecordFacetInstance = new GuidanceRecordFacet(this.host);
    }
    return this.guidanceRecordFacetInstance;
  }

  private scopedPermissionFacetInstance: ScopedPermissionFacet | null = null;
  createScopedPermissionFacet(): ScopedPermissionFacet {
    if (this.scopedPermissionFacetInstance === null) {
      this.scopedPermissionFacetInstance = new ScopedPermissionFacet(this.host);
    }
    return this.scopedPermissionFacetInstance;
  }

  private completionSummaryFacetInstance: CompletionSummaryFacet | null = null;
  createCompletionSummaryFacet(): CompletionSummaryFacet {
    if (this.completionSummaryFacetInstance === null) {
      this.completionSummaryFacetInstance = new CompletionSummaryFacet(this.host);
    }
    return this.completionSummaryFacetInstance;
  }

  private explicitCommandFacetInstance: ExplicitCommandFacet | null = null;
  createExplicitCommandFacet(): ExplicitCommandFacet {
    if (this.explicitCommandFacetInstance === null) {
      this.explicitCommandFacetInstance = new ExplicitCommandFacet(this.host);
    }
    return this.explicitCommandFacetInstance;
  }

  private inboxFacetInstance: InboxFacet | null = null;
  createInboxFacet(): InboxFacet {
    if (this.inboxFacetInstance === null) {
      this.inboxFacetInstance = new InboxFacet(this.host);
    }
    return this.inboxFacetInstance;
  }

  private recoveryFacetInstance: RecoveryFacet | null = null;
  createRecoveryFacet(): RecoveryFacet {
    if (this.recoveryFacetInstance === null) {
      this.recoveryFacetInstance = new RecoveryFacet(this.host);
    }
    return this.recoveryFacetInstance;
  }

  private permissionAskFacetInstance: PermissionAskFacet | null = null;
  createPermissionAskFacet(): PermissionAskFacet {
    if (this.permissionAskFacetInstance === null) {
      this.permissionAskFacetInstance = new PermissionAskFacet(this.host);
    }
    return this.permissionAskFacetInstance;
  }

  private dispatchFacetInstance: DispatchFacet | null = null;
  createDispatchFacet(): DispatchFacet {
    if (this.dispatchFacetInstance === null) {
      this.dispatchFacetInstance = new DispatchFacet(this.host);
    }
    return this.dispatchFacetInstance;
  }

  private conversationFacetInstance: ConversationFacet | null = null;
  createConversationFacet(): ConversationFacet {
    if (this.conversationFacetInstance === null) {
      this.conversationFacetInstance = new ConversationFacet(this.host);
    }
    return this.conversationFacetInstance;
  }

  private clarificationFacetInstance: ClarificationFacet | null = null;
  createClarificationFacet(): ClarificationFacet {
    if (this.clarificationFacetInstance === null) {
      this.clarificationFacetInstance = new ClarificationFacet(this.host);
    }
    return this.clarificationFacetInstance;
  }

  private settingsFacetInstance: SettingsFacet | null = null;
  createSettingsFacet(): SettingsFacet {
    if (this.settingsFacetInstance === null) {
      this.settingsFacetInstance = new SettingsFacet(this.host);
    }
    return this.settingsFacetInstance;
  }

  private instructionFacetInstance: InstructionFacet | null = null;
  createInstructionFacet(): InstructionFacet {
    if (this.instructionFacetInstance === null) {
      this.instructionFacetInstance = new InstructionFacet(this.host);
    }
    return this.instructionFacetInstance;
  }

  private submissionFacetInstance: SubmissionFacet | null = null;
  createSubmissionFacet(): SubmissionFacet {
    if (this.submissionFacetInstance === null) {
      this.submissionFacetInstance = new SubmissionFacet(this.host);
    }
    return this.submissionFacetInstance;
  }

  private environmentFacetInstance: EnvironmentFacet | null = null;
  createEnvironmentFacet(): EnvironmentFacet {
    if (this.environmentFacetInstance === null) {
      this.environmentFacetInstance = new EnvironmentFacet(this.host);
    }
    return this.environmentFacetInstance;
  }

  private longRunReportFacetInstance: LongRunReportFacet | null = null;
  createLongRunReportFacet(): LongRunReportFacet {
    if (this.longRunReportFacetInstance === null) {
      this.longRunReportFacetInstance = new LongRunReportFacet(this.host);
    }
    return this.longRunReportFacetInstance;
  }

  private collaborationFacetInstance: CollaborationFacet | null = null;
  createCollaborationFacet(): CollaborationFacet {
    if (this.collaborationFacetInstance === null) {
      this.collaborationFacetInstance = new CollaborationFacet(this.host);
    }
    return this.collaborationFacetInstance;
  }

  private mainAgentFacetInstance: MainAgentFacet | null = null;
  createMainAgentFacet(): MainAgentFacet {
    if (this.mainAgentFacetInstance === null) {
      this.mainAgentFacetInstance = new MainAgentFacet(this.host);
    }
    return this.mainAgentFacetInstance;
  }

  private guidanceFacetInstance: GuidanceFacet | null = null;
  createGuidanceFacet(): GuidanceFacet {
    if (this.guidanceFacetInstance === null) {
      this.guidanceFacetInstance = new GuidanceFacet(this.host);
    }
    return this.guidanceFacetInstance;
  }

  private summaryFacetInstance: SummaryFacet | null = null;
  createSummaryFacet(): SummaryFacet {
    if (this.summaryFacetInstance === null) {
      this.summaryFacetInstance = new SummaryFacet(this.host);
    }
    return this.summaryFacetInstance;
  }

  private missionFacetInstance: MissionFacet | null = null;
  createMissionFacet(): MissionFacet {
    if (this.missionFacetInstance === null) {
      this.missionFacetInstance = new MissionFacet(this.host);
    }
    return this.missionFacetInstance;
  }

  private taskStatusMonitorFacetInstance: TaskStatusMonitorFacet | null = null;
  createTaskStatusMonitorFacet(): TaskStatusMonitorFacet {
    if (this.taskStatusMonitorFacetInstance === null) {
      this.taskStatusMonitorFacetInstance = new TaskStatusMonitorFacet(this.host);
    }
    return this.taskStatusMonitorFacetInstance;
  }

  private instructionWindowDispatchFacetInstance: InstructionWindowDispatchFacet | null = null;
  createInstructionWindowDispatchFacet(): InstructionWindowDispatchFacet {
    if (this.instructionWindowDispatchFacetInstance === null) {
      this.instructionWindowDispatchFacetInstance = new InstructionWindowDispatchFacet(this.host);
    }
    return this.instructionWindowDispatchFacetInstance;
  }

  private missionSubmissionFacetInstance: MissionSubmissionFacet | null = null;
  createMissionSubmissionFacet(): MissionSubmissionFacet {
    if (this.missionSubmissionFacetInstance === null) {
      this.missionSubmissionFacetInstance = new MissionSubmissionFacet(this.host);
    }
    return this.missionSubmissionFacetInstance;
  }

  private missionHistoryFacetInstance: MissionHistoryFacet | null = null;
  createMissionHistoryFacet(): MissionHistoryFacet {
    if (this.missionHistoryFacetInstance === null) {
      this.missionHistoryFacetInstance = new MissionHistoryFacet(this.host);
    }
    return this.missionHistoryFacetInstance;
  }

  private workspaceRootFacetInstance: WorkspaceRootFacet | null = null;
  createWorkspaceRootFacet(): WorkspaceRootFacet {
    if (this.workspaceRootFacetInstance === null) {
      this.workspaceRootFacetInstance = new WorkspaceRootFacet(this.host);
    }
    return this.workspaceRootFacetInstance;
  }

  private agentProfileFacetInstance: AgentProfileFacet | null = null;
  createAgentProfileFacet(): AgentProfileFacet {
    if (this.agentProfileFacetInstance === null) {
      this.agentProfileFacetInstance = new AgentProfileFacet(this.host);
    }
    return this.agentProfileFacetInstance;
  }

  private controllerForwardingFacetInstance: ControllerForwardingFacet | null = null;
  createControllerForwardingFacet(): ControllerForwardingFacet {
    if (this.controllerForwardingFacetInstance === null) {
      this.controllerForwardingFacetInstance = new ControllerForwardingFacet(this.host);
    }
    return this.controllerForwardingFacetInstance;
  }

  private missionControlFacetInstance: MissionControlFacet | null = null;
  createMissionControlFacet(): MissionControlFacet {
    if (this.missionControlFacetInstance === null) {
      this.missionControlFacetInstance = new MissionControlFacet(this.host);
    }
    return this.missionControlFacetInstance;
  }
}
