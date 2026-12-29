/**
 * Mission 历史查询子门面（2026-12-30，拆分自 public-sdk.ts；读取层已迁到 orchestration 层，不再引用界面目录）。
 *
 * 抽出 queryMissionHistory（行为逐字保留）：状态目录缺失时拒绝隐式读取当前目录；运行态来源为租约
 * （活跃且属于当前进程实例）。读取层实现已迁到 orchestration/mission-history-reader.ts（旧 gui 路径保留 re-export）。
 */
import {
  queryMissionHistory as queryMissionHistoryReader,
  type MissionHistoryPage,
} from "../orchestration/mission-history-reader.js";

export interface MissionHistoryFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
  readonly runtime: {
    readonly missionLeaseStore: {
      readLeaseSummary(
        missionIdentifier: string,
        processInstanceId: string,
      ): Promise<{ readonly isActive: boolean; readonly isOwnedByCurrentProcess: boolean }>;
    };
    readonly processInstanceId: string;
  };
}

export class MissionHistoryFacet {
  constructor(private readonly host: MissionHistoryFacetHost) {}

async queryMissionHistory(input?: {
    pageSize?: number;
    pageIndex?: number;
    afterMissionIdentifier?: string;
  }): Promise<MissionHistoryPage> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "missing-state-directory",
        "未配置状态目录：无法读取 mission 历史（拒绝隐式读取当前目录）",
      );
    }
    const missionLeaseStore = this.host.runtime.missionLeaseStore;
    const currentProcessInstanceIdentifier = this.host.runtime.processInstanceId;
    return await queryMissionHistoryReader({
      stateDirectory: this.host.stateDirectory,
      ...(input?.pageSize === undefined ? {} : { pageSize: input.pageSize }),
      ...(input?.pageIndex === undefined ? {} : { pageIndex: input.pageIndex }),
      ...(input?.afterMissionIdentifier === undefined
        ? {}
        : { afterMissionIdentifier: input.afterMissionIdentifier }),
      /**
       * 运行态来源：**租约**。只有「租约活跃**且**属于本进程实例」才算真的在跑 ——
       * 这一条同时满足卡内「重启前 `running` 不得显示为运行中」。
       */
      isMissionActivelyRunning: async (missionIdentifier: string) => {
        const leaseSummary = await missionLeaseStore.readLeaseSummary(
          missionIdentifier,
          currentProcessInstanceIdentifier,
        );
        return leaseSummary.isActive && leaseSummary.isOwnedByCurrentProcess;
      },
    });
  }
}
