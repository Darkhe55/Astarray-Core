# SEC-02：本地敏感扫描完整性与外发边界
状态：in_progress（2026-11-23 对账）：01–07 部分交付；关键安全模块覆盖 **21/22**（`entrypoint` 90.9%，剩余 7 行不可达/需注入）；完整流扫描与 MCP 出口内容扫描已接；整卡未闭合。

## 验收记录（2026-12-14）

- 现状对账：本地扫描/出口边界实现与测试入口均在。
- L2 证据：`verify:security-coverage` 需要 `npm run test:coverage` 生成摘要；本次 coverage 已启动（后台），结果另记。
- 结论：维持 `in_progress`（卡内"完整流扫描与 MCP 出口内容扫"仍未完成）。
- 下一步：coverage 生成后核对覆盖率与缺口清单，再补完整流扫描。

执行规则：每轮只做一个编号检查点，超过三小时拆分；先核对当前代码和在途改动，已有能力复用。覆盖、删减前由工具备份；不覆盖他人工作。必须更新本卡状态和交付记录；共享台账存在并行冲突时提交独立状态补丁，不以未授权为由跳过状态记录。本卡不授权安装、真实付费模型调用、外发消息、提交推送或自动启用实验功能。需要依赖时先询问已有资源。沿用用户此前不要求编写/运行测试的交付口径，本卡列出验收条件但不自行执行测试或宣称通过；代码完成只能标 implemented-unverified。变量名必须可读，时间单位明确。公共核心只放通用契约，不复制外部界面实现或设计。

## 静态审查结论
1. 高优先级：`packages/core/src/tools/sensitive-content-access-policy.ts` 的 DefaultDlpScanner 使用 content.slice(0, 256 * 1024)；常量称 BYTES，实际为 UTF-16 code units。尾部未扫描仍返回 isSensitive:false，不能代表完整内容安全。
2. 规则覆盖缺口：DLP 与 `infra/redaction.ts` 分别维护规则；前者没有后者的裸 sk- 规则，后者没有前者的完整私钥/连接串覆盖。不能以其中一层代替另一层。
3. 需装配核查：`tools/builtins.ts` 的 assertSensitiveContentAllowed 在策略缺失时直接返回，gitReadonlyView 也条件调用。已发现正常注入和集成测试文件，但本轮未证明每个生产构造路径均不可漏装。
4. 身份声明需核查：解析器获得 dev+ino 且有 isSameResource，但 matchSensitivePath 本身只比较路径视图；不能仅凭取得 inode 宣称硬链接别名已拦截。lstat/stat 异常存在吞掉分支。
5. 本次没有读取真实凭据，也没有扫描用户真实敏感文件；上述为代码审查，不是已发生泄露结论。

## 01：完整扫描结果契约（优先实施）
替换“未命中即安全”为 clean / sensitive / incomplete / error，附规则版本、扫描范围、真实字节数、限制原因；旧调用方仅 clean 可继续。以 UTF-8 字节计量；大内容分块扫描或返回 incomplete，不默默截尾放行。跨块规则需状态机/有限最大匹配跨度，不能依赖随意的固定重叠长度保证多行私钥完整扫描。
每次限时/限内存；超限、未知编码、解码失败、不可支持容器返回 incomplete。扫描前不流出首块；所有将发往模型或外部的内容先完成相应检查。流式输出使用有界隔离缓冲，不能先发送后发现。

## 02：规则与出口策略统一
建立版本化检测器注册表，分别产生“阻断模型读取”和“日志掩码”策略，不能把全部内容脱敏后自动放行敏感文件。覆盖已支持厂商格式、Authorization/Cookie、GitHub 新旧 token 形态、私钥含多行与加密头、连接串、结构化敏感字段。只用人工构造假凭据。
高熵只作为补充信号，不以熵高低单独证明泄露/安全；泛 token 字段如普通标识应减少误报。测试假值豁免只限测试夹具，不开放全模式禁读绕过。规则测试不联网验证 token 是否可用。
错误/诊断只报告类别、范围和规则版本，不打印命中值、前后文、可逆摘要；不以裸秘密哈希作为公开审计键。日志编码防换行注入。

## 03：生产入口和资源身份
梳理 read/search/git/文档转换/OCR/插件/MCP/子进程输出/缓存/报告导出各入口，分别登记路径检查、内容检查、脱敏消费者和未支持范围。生产装配缺策略时启动失败或拒绝相关读取，不静默放行；测试替身必须显式隔离。
对已登记的受保护资源建立本地身份集合并比较硬链接身份；不递归扫描整台电脑找别名。身份解析异常不作安全结论；处理检查后替换，通过已验证句柄/读取后身份复核等机制防止 TOCTOU。策略变更或内容变更须使缓存失效。
归档/图片不因文本扫描未命中当安全；首版外发只允许已扫描结构化文本生成的内容，不自动带入任意附件、远程图或本地图片。

## 04：通用外发门禁和证据
外发门禁绑定来源项目、内容 revision、目标账户/设备、授权范围、规则版本；检查内容和最终导出元数据。脱敏导致内容变化要生成新 revision 并重走授权绑定。未认证、扫描未完成、来源无权、设备解绑均阻断。
产出公共调用链清单和静态反例记录；不在公开文档出现客户端布局、外部实现路径或用户真实信息。

## 05：凭据类型覆盖表（2026-10-28 补充，必做）

本节细化 02，不新建第二套扫描器。交付同目录 `SEC02_CREDENTIAL_COVERAGE.md`，每类列明：规则 ID/版本、格式依据及核对日期、裸值识别能力、字段/路径上下文要求、正例与相似非秘密反例的夹具 ID、已接入口、限制及验证状态。厂商格式变化时更新规则与覆盖记录，不把固定长度猜测当成永久规格；格式依据使用官方公开资料，不用真实凭据查询服务。

| 必须登记的类别 | 检测和隔离要求 |
|---|---|
| 已接入模型厂商的 API key | 对公开可识别前缀（包括裸 sk- 形态）与结构化字段分别检测；无稳定前缀的凭据依赖字段语义、凭据来源及隔离，不能宣称任意裸值可识别。逐项登记项目实际接入厂商，不因适配器存在便声称规则覆盖。 |
| GitHub/GitLab 与包仓库令牌 | 登记经典及细粒度/新式 token、npm 等已支持仓库凭据；覆盖普通文本、配置字段、认证 URL，不只识别旧前缀。 |
| 云服务凭据 | 登记 AWS 长期/临时访问标识、secret/session token，以及已接入 Azure/Google 等凭据；区分可识别标识与无固定格式秘密，关联字段可加强判定，不要求同一文件必须同时含完整凭据对才阻断已识别秘密。 |
| HTTP 与会话认证 | Authorization 的 Bearer/Basic、敏感 Cookie/Set-Cookie、OAuth access/refresh token、JWT 形态；Basic 编码不视为脱敏。JWT 结构不证明其有效，也不能因签名未验证就当安全。普通非认证 Cookie/标识保留明确反例。 |
| 私钥与服务账户文档 | PEM/OpenSSH/PGP 多行及加密私钥、服务账户私钥字段、密钥容器；不解密容器，不向模型暴露正文。公钥/证书与私钥应区分，但既有敏感路径禁读规则不因内容似乎公开而放宽。 |
| 数据库、消息服务与 webhook 凭据 | 含密码连接串、已接入服务令牌、带签名/鉴权查询参数的 webhook 或访问链接；普通无认证 URL 不一律判秘密。参数名称与已知服务结构参与判定。 |
| 无固定格式秘密 | 密码、客户端 secret、自定义 API key、随机 token；结合字段和受保护来源判定，不能用正则或熵声称识别全部裸值。明确列出无法仅靠内容识别的情况及对应隔离措施。 |

类型表每行必须有结论：已实现未验证 / 已验证（附证据）/ 部分支持 / 不支持及理由。禁止空白行被汇总为“全部常见密钥支持”。不支持类别不得静默跳过；已知受保护来源仍拒绝访问，无来源且无格式特征的残余风险如实记录。命中后默认整个模型返回结果拒绝；不得改成返回命中上下文或只遮住一部分秘密。

## 06：类型 × 模型可见通道矩阵（必做）

在覆盖文档中以 05 的类别为行、下列通道为列，登记实际生产调用链和结果；共用扫描器可复用规则夹具，但每个通道仍需自己的最终出口证据，不能用扫描函数结果替代生产接线。

- 文件全文、范围读取、搜索命中及前后文、目录元数据；分段读取不能绕过敏感资源判定。
- Git diff/show/log、命令 stdout/stderr、异常和退出诊断。
- 插件/MCP 工具结果、网络响应、文档转换、OCR、归档解析；未支持格式标 incomplete，不伪称 clean。
- 缓存命中、恢复记录、Agent 汇报/反馈、摘要与长期记忆读取。
- 模型请求最终装配出口、日志/诊断导出和授权范围内的外发出口。

每格记录入口函数→检测器→结果消费者→最终模型/外发出口、策略版本、预期拒绝或脱敏行为、当前证据状态；不存在的通道写 not-applicable 并附检索依据，不编造实现。模型读取阻断与日志脱敏分别验收。可信网络适配器发送给目标服务的认证头属于受保护认证通道，不得误送模型或转发到无关目标。

待验证场景必须包括：裸值/字段值、长文件尾部、分块边界、多字节字符、转义与换行、受支持的编码转换、旧缓存、重启恢复、策略缺失、扫描异常、超限、读取中资源替换、符号/硬链接别名。转换与解码有界，不递归尝试无限编码；不能由模型声明“已解码安全”。扫描通过的字节/版本与实际返回对象必须一致，禁止检查 A 后返回 B。

执行本卡仍不要求编写或运行测试；上述是必须交付的验收矩阵及后续验证条件，不得填写虚构的通过记录。若后续另获验证授权，只用人工构造的无效凭据和本地假服务，必须观察最终模型请求/工具返回/外发记录中的零泄露，而不是只断言扫描器返回 sensitive。

## 07：凭据隔离与最小读取能力（必做）

- 凭据解析由可信本地适配器完成；工作 Agent 仅获得不含秘密的账户/凭据引用。引用须绑定服务和操作范围，不能变成任意目标请求的通用认证能力。
- 子进程环境采用允许列表，不默认继承宿主凭据环境变量；shell、插件、转换器和模型生成脚本不持有凭据库访问权。检查环境变量、命令行、工作目录、标准输入及错误返回，避免通过诊断输出泄露。
- 对通用 shell 落实操作系统可执行的文件/进程隔离；仅检查模型工具参数不算隔离。所在平台无法隔离凭据资源时，拒绝具有该访问能力的通用执行路径并明确标记能力缺口，不用提示词代替保障。
- 认证请求凭据只发给绑定的合法服务；重定向或目标变更重新校验，不携带认证信息跨目标透传。不把请求头、SDK 配置、原始异常、进程转储或完整环境写入日志/模型结果。
- 本地扫描器检查正文不等于允许模型读取正文。命中/未完成/错误均不向模型返回原文；扫描暂存域对工作 Agent 不可读。禁止为了建立匹配库而遍历用户真实凭据或把真实秘密送入模型。
- 继承全模式敏感内容禁读规则：放权、会话提权、上级批准及“测试用途”不能绕过。无固定格式秘密主要依赖隔离，不宣传内容扫描能做到绝对识别。

实施顺序：01 → 02（含 05 类型表）→ 03（含 06 通道清单、07 隔离）→ 04。覆盖矩阵逐步补全；任何一项只有接口、空回调或注释而无执行消费者，保持未完成。交付时区分“常见类型检测覆盖”“通道接线覆盖”“凭据隔离边界”三个结论，不能合并成笼统的安全通过。

## 验收条件（待验证）
秘密在阈值之后/分块边界/多字节字符后仍不漏判；扫描超时不放行；规则覆盖差异消除；裸 token 与普通标识区分；日志无原文；缺失注入拒绝；符号/硬链接和读取中替换；缓存旧 verdict 失效；外发扫描失败零网络发送。不能报告“检测所有秘密”，明确不支持格式及受限覆盖。
参考：[OWASP Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)。


## 检查点记录

### 01 完整扫描结果契约——**部分交付**（2026-10-28）

**审查发现（实测）**：`DefaultDlpScanner` 用 `content.slice(0, 256 * 1024)`：常量写 BYTES、实际是
**UTF-16 code units**；**尾部未扫仍返回 `isSensitive:false`**；结果里没有规则版本/扫描范围/字节数/
限制原因 ⇒ 调用方无法区分"扫完且干净"与"没扫完"。

**交付**：
| 要点 | 位置 | 说明 |
|---|---|---|
| 四态契约 | `packages/core/src/tools/sensitive-content-scan-contract.ts` | `clean / sensitive / incomplete / error`；**只有 clean 可继续** |
| 字节计量 | 同文件 | `Buffer.byteLength(utf8)`；按字节切块；流式 `TextDecoder(fatal:true)` |
| 不默默截尾 | 同文件 | 超字节上限（缺省 2 MiB）/ 超时限（缺省 2000ms）⇒ `incomplete` + "已扫 N/M 字节" |
| 有界 carry | 同文件 | 跨块匹配用 ≤8 KiB 的显式 carry 上限（覆盖多行私钥/长 token） |
| 结果自描述 | 同文件 | `ruleSetVersion`/`scannedByteCount`/`totalByteCount`/`unit`/`limitReason`/`matchedRuleIdentifiers`/`isTruncated`/`isClean` |
| 策略层接线 | `sensitive-content-access-policy.ts` | 优先 `scanTextContentDetailed`，非 clean 一律抛 `sensitive-content-read-denied`；旧扫描器走布尔兼容 |
| 旧接口兼容 | 同文件 | `scanTextContent` 由四态折叠，`incomplete`/`error` 折叠为 `isSensitive:true`（保守） |

**未做（如实）**：规则覆盖仍最小集（02/05 未做；**裸 `sk-` 与 redaction 规则差异未消除**）；
通道矩阵（06）、外发门禁（04）、**流式有界隔离缓冲**均未做；未跑任何一条扫描路径。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 02 版本化检测器注册表（阻断 / 掩码两套出口）——**部分交付**（2026-10-28）

**审查发现**：规则此前**两套各维护**（policy 的 DLP 列表 vs `redaction.ts` 的脱敏列表）⇒
**裸 `sk-` 只有掩码层有、DLP 层没有**；私钥加密头、GitHub 细粒度、npm/GitLab token、JWT、
敏感 Cookie 覆盖不全，两层漂移无法核对。

**交付**：
| 要点 | 位置 | 说明 |
|---|---|---|
| 单一目录 | `packages/core/src/tools/credential-detector-registry.ts` | 每条规则定义一次；`CREDENTIAL_DETECTOR_CATALOG_VERSION` |
| 阻断视图 | 同文件 `selectDetectorRulesForModelRead()` | 非全局新正则（避免 test lastIndex 污染） |
| 掩码视图 | 同文件 `selectCredentialMaskingRules()` | 全局新正则 + 替换；**掩码不等于放行** |
| 覆盖类别 | 同文件 | 厂商 key（Anthropic/OpenAI 兼容裸 sk-/Moonshot）、GitHub 经典+细粒度、GitLab、npm、AWS（AKIA/ASIA + secret 字段）、Authorization Bearer/Basic、敏感 Cookie、JWT、PEM 含加密头、连接串、结构化字段/赋值 |
| 接入 | `sensitive-content-scan-contract.ts` / `infra/redaction.ts` | 扫描默认规则与脱敏默认规则都从该目录派生 |

**未做（如实）**：**覆盖表（05）未写**、通道矩阵（06）未做、高熵信号未使用、
无稳定前缀厂商（智谱/云知声）未登记、日志换行注入防护未做；未用人工假凭据跑过任何规则，
也没有"两视图覆盖差异"的自动化守卫。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 03 生产入口 fail-closed + 硬链接身份——**部分交付**（2026-10-28）

**审查发现**：`builtins.ts` 三处敏感策略调用全是**条件式**（缺失即放行），
`assertSensitiveContentAllowed` 在策略缺失时**直接 return**；`searchProjectText` 也把
`policy ?? null` 传下去 ⇒ **装配漏注入 = 静默放行**，且无启动期检查。
身份侧：`SensitiveResourceIdentity` 已有 `deviceInode`，但 `matchSensitivePath` 只比三种**路径视图**，
**硬链接别名识别不了**。

**交付**：
| 要点 | 位置 | 说明 |
|---|---|---|
| fail-closed 装配 | `builtins.ts` `resolveSensitiveContentPolicy` | 新增 `requireSensitiveContentPolicy`；为 true 且策略缺失 ⇒ `sensitive-content-read-denied`（覆盖 readFile/listDirectory/gitReadonlyView/searchProjectText） |
| 生产恒要求 | `policy-wrapper.ts` + `application-runtime.ts` | 透传并在生产 wrapper 置 `true`；测试替身不设该标志才保留旧行为 |
| 硬链接身份 | `sensitive-content-access-policy.ts` | 管理员扩展路径建 `dev+inode` 缓存；路径视图不匹配但 inode 命中 ⇒ `admin-extended-identity`；解析失败记为未知（不作安全结论） |
| 入口清单 | `docs/adr/0069-…md` | 只登记**已核实**的 4 个入口；文档转换/OCR、插件/MCP、子进程输出、缓存、报告导出、模型最终出口标 **未覆盖**（附检索依据） |

**未做（如实）**：**TOCTOU 未解决**（无句柄读取/读取后复核）；硬链接身份只覆盖管理员扩展路径；
未覆盖通道仍未取证据；未跑"缺策略 ⇒ 拒绝""硬链接别名 ⇒ 拒绝"任何一条。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 04 通用外发门禁与静态反例——**部分交付**（2026-10-28）

**审查发现**：仓库里**没有通用外发门禁**。现有外发相关组件都是专用场景（反馈进程=本机 IPC、
MCP 桥=外部工具服务、秘书契约=默认关闭且投递链路未实现）——没有任何一处能回答
"这份内容能不能发出去、发给谁、依据哪次授权"。

**交付**：
| 要点 | 位置 | 说明 |
|---|---|---|
| 纯判定门禁 | `packages/core/src/tools/outbound-content-gate.ts` | 认证 / 来源项目 / revision / 目标账户设备 / 授权范围 / 规则版本 / 扫描结论 / 脱敏哈希 / 导出元数据逐项核对 |
| 原因码 | 同文件 | `not-authenticated`、`scan-incomplete`、`scan-not-clean`、`rule-version-mismatch`、`reauthorization-required`、`content-hash-mismatch`、`revision-mismatch`、`target-mismatch`、`device-unbound` 等逐条返回 |
| 脱敏语义 | 同文件 | 脱敏改变内容 ⇒ 旧授权失效，返回应批准的**新 `{revision, hash}`** |
| 公共入口 | `public-sdk.ts` | 导出 `evaluateOutboundContentGate` / `computeOutboundContentHash` 与类型 |
| 调用链清单 | `docs/adr/0070-…md` | 逐一登记**设计上的调用点**，并明确"除反馈进程外都不是已接线" |
| 静态反例 | 同文件 | 10 条设计期反例（未认证/扫描未完成/解码失败/命中私钥/规则版本/脱敏复用旧授权/检查 A 导出 B/设备解绑/目标账户/来源项目） |

**未做（如实）**：**没有生产调用方**（调用点均未接线，REMOTE-01 本身未实现）；
授权绑定**无持久化存储**；**无设备注册表**；未与秘书/投递链路联动；
**门禁信任传入的 `scanResult`，不重新扫描**；10 条反例**全部没跑过**。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 05 凭据类型覆盖表——**部分交付**（2026-10-28）

**交付**：
| 交付物 | 位置 | 说明 |
|---|---|---|
| 覆盖表 | `docs/tasks/SEC02_CREDENTIAL_COVERAGE.md` | 19 行类别 × 9 列（规则 ID/版本、格式依据、裸值识别、上下文要求、正例/反例夹具、已接入口、限制、结论） |
| 夹具 | `packages/core/src/testing/credential-detection-fixtures.ts` | 26 条人工构造假值（`FAKE` 前缀/`.invalid` 域名），正反例成对，ID 稳定可引用 |

**逐类结论分布**：已实现未验证 12 类；**部分支持** 5 类（AWS secret 字段、敏感 Cookie、
OAuth token、服务账户 JSON、无固定格式秘密）；**不支持** 3 类（无稳定前缀厂商、
Azure/GCP 凭据、webhook 带签名链接）。**没有任何一行标"已验证"。**

**明确写出的缺口**：①`private_key` **不在**字段规则里（GCP 服务账户只靠 PEM 头命中）；
②无字段名裸秘密无法可靠识别（交 SEC-02-07 隔离，不以正则兜底）；
③格式依据**未联网核对官方文档**（离线环境，需在有网时复核并升版本）；
④仅两处入口消费目录（模型读取阻断 + 日志掩码），其余通道未接（SEC-02-06）。

**验证状态**：未编写/未运行测试；未为新夹具建立任何自动守卫。

### 06 类型 × 模型可见通道矩阵——**部分交付**（2026-10-28）

**交付**：`docs/tasks/SEC02_CHANNEL_MATRIX.md`
① 15 条通道的**入口→检测器→消费者→出口**调用链表（含 not-applicable 的检索依据）；
② A–G 七类 × 15 通道的覆盖矩阵（✅/🟡/❌/—）；
③ 本轮修复的通道证据；④ 待补清单；⑤ 验证状态。

**静态审计发现并修复的真实缺陷**：`searchProjectText` 收到 `sensitiveContentPolicy` 却**从未使用** ——
只跳过敏感文件名，命中行直接截取 200 字符返回（注释声称会按内容丢弃，实际没有调用）。
⇒ 名称正常但内容含凭据的文件会把秘密送给模型。修复：读取后、**切行前**对整份内容做四态扫描，
非 clean ⇒ **整文件跳过**、不返回任何行。

**矩阵结论（最关键三条）**：
1. **通道 13「模型请求最终装配出口」完全没有扫描** —— 最后一道闸不存在；
2. **通道 7/12/14 只有掩码、没有阻断**（MCP 结果、摘要/记忆、日志导出）——
   按卡内口径"掩码不等于放行"，**不算通过**；
3. 通道 9/10/11（文档转换/归档/缓存）**未核实**是否存在把内容返回模型的路径。

**验证状态**：未编写/未运行测试；修复只过了 `typecheck`/`eslint`/`build`，**没有跑过任何检索用例**。

### 07 凭据隔离与最小读取——**部分交付**（2026-10-28）

**审查发现（实测）**：**所有**创建子进程的地方都整体继承宿主环境（`...process.env`），共 5 处：
反馈进程 `fork`、`git` 子进程、**集成测试命令**、**证据命令**、zip 解压器 ——
宿主上任何 `*_API_KEY`/`*_TOKEN` 都会进入这些子进程（集成测试/证据命令还可能是模型生成的）。
另外没有"凭据引用"契约，MCP 结果只掩码不阻断，也没有"交给模型前再检查一次"的兜底。

**交付**：
| 要点 | 位置 | 说明 |
|---|---|---|
| 子进程环境允许列表 | `infra/subprocess-environment-allowlist.ts` | 只复制显式允许名；即使白名单命中凭据命名也**排除**；只记录**被排除的名字**，绝不读值；提供装配自检 |
| 5 处调用点改造 | supervisor / git-process / git-integration-coordinator / mission-orchestrator / zip-installer | 全部改为受限环境 |
| 凭据引用与中介 | `tools/credential-broker.ts` | 引用不含秘密；服务与操作范围校验（**不得跨目标透传**）；只有可信解析端口能换秘密；空秘密拒绝 |
| 模型/日志兜底 | 同文件 `assertModelVisiblePayloadHasNoCredential` | 同源四态扫描；非 clean 即拒，错误只带规则/原因，**不回显命中值** |

**未做（如实）**：**凭据解析端口无生产实现**（provider 凭据仍走既有存储，"只拿引用"尚未成立）；
**OS 级隔离未做**；扫描暂存域未实现；原始异常/进程转储未逐一收口；MCP 结果仍"掩码不阻断"；
未跑"宿主有 key 时子进程看不到""跨服务复用引用被拒""模型载荷含 key 被拒"任何一条。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

## 覆盖证据（2026-11-23，门禁转全绿后首次可测）

- `vitest run --coverage --maxWorkers=2`：**5715 tests 全绿**，生成 `coverage/coverage-summary.json`；
  **全局分支覆盖 80.78% < 85% 阈值**（lines/functions/statements 达标）⇒ 门槛未过，**真实缺口**。
- `npm run verify:security-coverage`：关键安全模块 **18/22 达到 95%**；未达标：

| 模块 | 行覆盖 | 备注 |
|---|---|---|
| `packages/core/src/feedback-process/mailbox-journal.ts` | 92.75% | 128/138 |
| `packages/core/src/tools/policy-wrapper.ts` | 90.20% | 129/143 |
| `packages/core/src/tools/sensitive-content-access-policy.ts` | **74.11%** | 63/85（最低，且卡内静态审查点 1/4 正落在此文件） |
| `packages/core/src/feedback-process/entrypoint.ts` | 87.01% | 67/77 |

**后继（明确）**：为上述 4 个模块补分支用例（优先 `sensitive-content-access-policy` 的截断/身份核对分支），
并把全局分支提升到 ≥85%；在达标前，不宣称 SEC-02 覆盖完成。
2026-11-23 施工入口：历史待决项按[当前产品决策与验收口径](../reports/PRODUCT_DECISIONS_2026-11-23.md)执行。实施进度与剩余证据仍按本卡记录。

## D8 覆盖率补测（2026-11-23，第 66 轮）

新增 `sec02-sensitive-access-branches.test.ts`（8 条）覆盖此前未命中的分支：

- 身份解析：不存在路径（realPath/deviceInode=null）、**硬链接别名按 dev+inode 身份拦截**（管理员扩展路径）、
  扩展路径不存在不误伤、管理员扩展正则命中；
- 四态 → 旧布尔接口的**保守折叠**：命中=true 带类别、干净=false、超预算=incomplete 且 true；
- 目录过滤：敏感名 + 管理员正则都过滤、普通名保留。

`coverage-final.json`（定向）显示未命中语句已从 `sensitive-content-access-policy` 的 29 处降至
覆盖上述区域后的剩余项；完整百分比待下一轮全量覆盖率复核。**未达标模块**：`policy-wrapper`（90.20%）、
`mailbox-journal`（92.75%）、`feedback-process/entrypoint`（87.01%）仍待补测。
## 覆盖补测：信箱日志（2026-11-23，第 67 轮）

新增 `mailbox-journal-branches.test.ts`（9 条）：

- **重放去重**：同 messageId 同内容 ⇒ 计数递增但不重复入库；同 messageId 异内容 ⇒ `operation-not-idempotent`；
  有重放记录但邮箱无消息（状态不一致）⇒ 报错而非静默重发；同幂等键异内容拒绝、同内容返回原序号；
- **回复路由**：未装配守卫的回复 ⇒ `task-sequence-permission-denied`；装配守卫 ⇒ 被调用且能查原消息；
- **应用状态**：`applied` → `idempotent-replay` → `ignored-stale` → `not-found`（消息/收件人两种缺失）；
- **上下文状态**：命中写回、未知收件人/消息静默返回；空目录列举 `[]`、有文件时解码收件人 ID。

**覆盖率**：待全量覆盖率复核后记录逐模块数值（定向运行只能证明分支被执行，不足以更新百分比）。
## 全量覆盖复测（2026-11-23 第 67 轮）

`vitest run --coverage --maxWorkers=2`：**5754 tests 全绿**；**全局分支 80.87%**（上一轮 80.78%，仍低于 85%）。
`verify:security-coverage`：**关键安全模块 20/22 达标（95%）**——较上一轮增加 2 个：

| 模块 | 行覆盖 | 状态 |
|---|---|---|
| `sensitive-content-access-policy` | 已达标（≥95%） | ✅ |
| `mailbox-journal` | 已达标（≥95%） | ✅ |
| `policy-wrapper` | 90.20%（129/143） | ❌ 待补 |
| `feedback-process/entrypoint` | 87.01%（67/77） | ❌ 待补 |

**后继**：为 `policy-wrapper` 与 `entrypoint` 补分支用例至 95%；全局分支距 85% 仍差约 4 个百分点。
## D8 收口状态（2026-11-23）

`policy-wrapper` 达标；`entrypoint` 行覆盖 70/77（约 90.9%），剩余 7 行为**不可达/需注入**：
`186` 空返回守卫、`238` 清理循环、`276/283` 守卫内部分支、`305/312/313` 初始化失败 catch。
因此安全模块为 **21/22**，`entrypoint` 作为明确阻塞点保留（不改代码凑覆盖率）。
### B10 处置（2026-11-24）

- 删除 `feedback-process/entrypoint.ts` 中永不成立的空守卫：原 `feedbackTaskStore === null` 分支
  （模块级可空变量在 journal 构造前刚赋值）改为**局部常量**捕获，守卫与未使用变量一并移除。
- 剩余未覆盖分支（如实）：
  1. `runDeliveryStep` 在初始化完成前的防御性早返回；
  2. 反馈进程初始化失败的 catch（`protocolError` + `exit(1)`）——需要故障注入才能覆盖；
  3. 回复路由守卫的 `resolveTask` 主体（仅子进程处理回复标记消息时触达）。
- 结论：删除死代码后行数减少；其余为**故障/防御路径**，本机无故障注入夹具，暂记"维持现状+理由"，
  是否以重构换取覆盖由用户裁决。不宣称 95% 已达标。
### 覆盖率复测（2026-11-24，第 114 轮）

- 全局分支：**81.33%**（上次 80.98%；本轮及前几轮共新增约 60 条纯测用例 ⇒ +0.35pp）。
- 距 85% 阈值约 **940 条分支**；按当前速度（60 用例/0.35pp）需约 **600–700 条用例**，估 8–12 人日，
  且剩余集中在 `main-controller`、`commands`、`application-runtime`、`public-sdk` 四个大文件。
- 结论：B9 不宜继续零敲碎打；建议**专题投入**或由用户裁决**调整阈值/接受现状**。
- 安全模块口径不变（21/22）；`entrypoint` 处置见本卡 B10 节。

### B10 收口（2026-11-24，故障注入重构后）

`feedback-process/entrypoint.ts` 已改为**可注入**（journal/worker 工厂、投递定时器），并补 5 条故障用时例：

| 指标 | 结果 |
|---|---|
| Statements | **98.72%**（155/157） |
| Branches | **97.59%**（81/83） |
| Functions | **100%**（32/32） |
| Lines | **98.68%**（150/152） |

覆盖到的路径：DomainError/普通 Error 初始化失败（错误码分别原样/unknown + exit 1）、
子进程回复路由守卫真实读任务链并拒绝无发布者任务、关闭时清理待触发重投定时器、定时器触发后投递执行。
剩余 2 条语句是"投递步骤在初始化前被调用（不变量被破坏）"的**不可达防御**（公共 API 无法触发）。
**结论：B10 的 95% 目标已达成（≥97.5% 三项，函数 100%）**；不再宣称"未收口"。
