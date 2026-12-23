/**
 * dsh-session-consistency — browser half.
 *
 * Hand-written window.__ModuleLoader__ factory (same wrapper shape as the
 * tsdown output of dsh-usage-statistics-panel / dshmarket): the host module
 * loader executes the factory with a require that resolves the host-provided
 * client packages (@deepseek-ai/dsh-client-ui-primitives, react).
 *
 * UI follows the official dsh-usage-statistics-panel conventions:
 *  - scoped CSS injected via <style data-plugin-css> (no inline styles for layout)
 *  - --dsw-alias-* design tokens only (theme-aware, light/dark)
 *  - segmented control built from Button(ghost, sm) inside a bordered group
 *  - card / modelRow / sectionHead layout shapes
 *
 * Panels:
 *  - plugins.bundle.config (keyed by package name) → the Plugins page detail
 *  - main + sidebar.panellist → a standalone global panel ("会话管理")
 *
 * Locale: two dictionaries (zh / en) registered under the plugin namespace;
 * t() falls back key→key when the host locale service is absent.
 */
window.__ModuleLoader__.load({
	id: "dsh-session-consistency",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		var React = require("react");
		var primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		var Button = primitives.Button;
		var clsx = function () {
			var parts = [];
			for (var i = 0; i < arguments.length; i++) {
				var a = arguments[i];
				if (!a) continue;
				if (typeof a === "string") parts.push(a);
				else if (typeof a === "object") for (var k in a) if (a[k]) parts.push(k);
			}
			return parts.join(" ");
		};

		var BUNDLE_NAME = "dsh-session-consistency";
		var PANEL_ID = "session-consistency";
		var PANEL_ORDER = 31; // right after usage-stats (30)
		var LOCALE_NS = "sessionConsistency";

		var zh = {
			meta: { title: "会话管理", description: "检查 DSH 会话三处存储（会话目录 / 元数据缓存 / 索引）的一致性，先备份再清理墓碑、陈旧索引与缺会话目录的归档残留。" },
			nav: "会话管理",
			refresh: "刷新",
			checking: "检查中…",
			summaryTitle: "一致性摘要",
			sessionsTitle: "会话列表",
			purgeTitle: "清理残留",
			status_active: "活跃",
			status_archived: "已归档",
			status_tombstone: "纯墓碑",
			status_orphan: "孤儿",
			status_missing: "陈旧索引",
			status_subagent: "子代理",
			unindexedNotArchivable: "未入索引的子代理/孤儿会话不参与归档、恢复或永久删除",
			residualArchived: "缺目录",
			purgeTargets: "待清理对象",
			purgeEmpty: "没有需要清理的残留，三处数据一致。",
			purgePlanHint: "只清理没有会话数据的残留：墓碑、陈旧索引、缺会话目录的归档会话。数据完好的归档会话不会被动到；清理前先备份到 workspace 的 backup/。",
			purgeOrphans: "连同孤儿一起清理（有数据但不在索引中的会话）",
			runPurge: "执行清理",
			purging: "清理中…",
			purgeDone: "已清理 {n} 个残留，释放 {size}，备份在 {dir}",
			purgeDoneMany: "已清理 {n} 个残留，释放 {size}；分 {batches} 批备份，首份在 {dir}",
			purgePartialFailed: "已清理 {n} 个残留，但后续批次失败：{msg}（已成功批次的备份在 {dir}）",
			confirmPurge: "确认清理 {n} 个残留对象？会先备份，删除后需从备份恢复。",
			error: "出错了",
			total: "总计",
			reclaimed: "预计可释放",
			activeHint: "活跃会话与数据完好的归档会话不受影响",
			archivedHint: "已归档 {n} 个（侧栏隐藏、数据完好，可用「已归档」筛选查看或恢复）",
			modified: "修改时间",
			size: "大小",
			title: "标题",
			status: "状态",
			filterAll: "全部",
			noSessions: "（无会话）",
			noMatch: "没有匹配当前筛选的会话（试试清空搜索或切换过滤器）",
			clearFilters: "清空筛选",
			tabSessions: "会话",
			tabDoctor: "体检",
			doctorUnavailable: "体检功能需要工作区内存在 tools/workspace-doctor/lib（磁盘/重复/引用/备份/tmp 检查由它驱动）。",
			doctorScore: "健康分",
			doctorFindings: "检查发现",
			doctorDisk: "磁盘占用",
			doctorDupes: "重复文件",
			doctorDupesEmpty: "未发现 ≥1MiB 内容重复文件",
			doctorBroken: "失效路径引用",
			doctorBrokenEmpty: "无失效引用",
			doctorBackups: "备份清单",
			doctorTmp: "tmp/ 占用",
			doctorSubtitle: "只读综合诊断：工作区 + DSH 会话与运行态",
			doctorGeneratedAt: "生成于 {time}",
			doctorDuration: "耗时 {ms} ms",
			doctorGradeExcellent: "优秀",
			doctorGradeGood: "良好",
			doctorGradeAttention: "需关注",
			doctorGradeRisk: "风险",
			doctorChecks: "检查项",
			doctorOk: "通过",
			doctorInfo: "提示",
			doctorWarn: "警告",
			doctorError: "错误",
			doctorIssues: "待处理",
			doctorOnlyIssues: "仅问题",
			doctorAreaAll: "全部领域",
			doctorSearch: "搜索检查项或建议…",
			doctorNoMatches: "没有匹配当前筛选的检查项",
			doctorAllClean: "所有检查项均通过，未发现问题",
			doctorCountShown: "显示 {shown} / 共 {total}",
			doctorLevel_ok: "通过",
			doctorLevel_info: "提示",
			doctorLevel_warn: "警告",
			doctorLevel_error: "错误",
			doctorArea_disk: "磁盘",
			doctorArea_dupes: "重复文件",
			doctorArea_docs: "文档引用",
			doctorArea_backups: "备份",
			doctorArea_tmp: "临时文件",
			doctorArea_sessions: "会话",
			doctorArea_other: "其他",
			doctorSuggestions: "建议",
			doctorSessionTitle: "DSH 会话与运行态",
			doctorSessionNote: "专项检查独立于工作区健康分；只读，不会修改任何会话数据。",
			doctorSessionTotal: "会话总数",
			doctorSessionActive: "活跃",
			doctorSessionArchived: "已归档",
			doctorSessionResidual: "残留",
			doctorSessionOrphan: "孤儿",
			doctorSessionSubagent: "子代理",
			doctorSessionLive: "内存运行时",
			doctorSessionLiveArchived: "归档驻留内存",
			doctorSessionPending: "待延迟删除",
			doctorSessionDisk: "日志占用",
			doctorSessionCacheMissing: "缺缓存",
			doctorDiskDetail: "磁盘占用详情",
			doctorTopDirs: "顶层目录",
			doctorLargest: "最大文件",
			doctorUsageTitle: "DSH 用量概览",
			doctorUsageTokens: "累计 Tokens",
			doctorUsageDays: "活跃天数",
			doctorUsageLast: "最近使用",
			doctorUsageTopModel: "最常用模型",
			doctorUsageGoal: "10 亿 Token 目标",
			doctorUsageUnavailable: "未找到可用的用量库",
			doctorBackupsTitle: "备份与临时文件",
			doctorStaleBackups: "超龄备份",
			doctorTmpByExt: "tmp/ 构成",
			doctorDays: "{n} 天",
			doctorIgnoredRefs: "另有 {n} 条结构性忽略引用（列出但不计分）",
			ariaDoctorArea: "体检领域筛选",
			ariaDoctorLevel: "体检等级筛选",
			files: "{n} 个文件",
			archive: "归档",
			unarchive: "恢复",
			archiving: "处理中…",
			deleting: "删除中…",
			archiveDone: "已{op} {n} 个会话",
			archivePartial: "{ok} 个成功，{fail} 个失败",
			archiveActiveConfirm: "归档会让宿主先停止该会话正在运行的工作（stopActivity）。确定归档「{title}」？",
			noArchiveData: "该会话已无数据，无法归档/恢复",
			hidden: "已归档",
			hiddenHint: "「已归档」筛选列出归档会话：GUI 侧栏不显示，数据完好。恢复后重新出现在侧栏。",
			filterVisible: "显示中",
			deleteTitle: "清理归档",
			deleteHint: "永久删除勾选的归档会话（会话目录 + 元数据缓存 + 索引三处），删除前恒先备份到 workspace/backup/。",
			deleteSelectedN: "删除选中 ({n})",
			deletePreview: "将永久删除：",
			deleteConfirm: "确认永久删除 {n} 个归档会话？会先备份，但恢复需手工操作。",
			deleteSkipped: "（另有 {n} 个未归档会话会被跳过）",
			deleteNothingEligible: "选中的会话都不在归档中；先归档才能永久删除，或改用「清理残留」。",
			deleteDone: "已删除 {n} 个会话（释放 {size}），备份在 {dir}",
			deleteNothing: "没有勾选任何会话。",
			deferLiveConfirm: "有 {n} 个归档会话仍被 DSH 运行时占用（刚打开或刚归档，宿主的 live 运行时尚未卸载），当前无法安全删除。是否登记为「下次启动 DSH 时自动删除」？完全退出并重新打开 DSH 后，插件会在会话被重新打开前先备份再永久删除它们。",
			deferLiveMixedConfirm: "有 {n} 个归档会话仍被 DSH 运行时占用；另有 {rest} 个当前可直接删除。是否登记这 {n} 个为「下次启动 DSH 时自动删除」，并立即按原流程备份删除其余 {rest} 个？",
			deferLiveDone: "已登记 {n} 个归档会话：完全退出并重新打开 DSH 后会自动备份并永久删除。",
			deferLiveDoneAndDeleted: "{deferred} 个归档会话已登记到下次启动自动删除；另有 {deleted} 个已立即删除。",
			selectAllShown: "全选当前筛选结果",
			searchHint: "搜索标题或 ID（Ctrl+F）",
			sortTime: "最近",
			sortTitle: "标题",
			sortSize: "体积",
			selHiddenByFilter: "{n} 个已选项被当前筛选隐藏",
			dismiss: "关闭",
			clearSelection: "清空选择",
			selected: "已选 {n}",
			purgePreviewShow: "查看目标",
			purgePreviewHide: "收起目标",
			purgePreviewMore: "… 还有 {n} 个",
			noLog: "无日志",
			hasCache: "有缓存",
			batchArchiveConfirm: "确认归档 {n} 个会话？运行中的会话会被宿主先停止（stopActivity）。",
			copyId: "复制 ID",
			copyIdDone: "已复制会话 ID",
			copyFail: "复制失败，请手动选择",
			retry: "重试",
			deleteIndexOnly: "（其中 {n} 个已被 DSH 回收数据，仅剩索引残留——删除只清理索引，不释放空间）",
			search: "搜索标题或 ID…",
			batchArchive: "归档选中",
			batchUnarchive: "恢复选中",
			batchDelete: "删除选中",
			batchNoop: "勾选若干会话后可批量归档/恢复/删除",
			purgeBreakArchived: "归档残留",
			purgeBreakTombstone: "墓碑",
			purgeBreakMissing: "陈旧索引",
			purgeOrphanHint: "另有 {n} 个孤儿会话（有磁盘/缓存数据但不在索引中），打开上方开关可一并清理",
			subagentHint: "另有 {n} 个子代理会话（父会话派生的 continuable 记录，本就不在侧栏索引中）；它们不是残留，任何清理都不会触碰。",
			aiPromptTitle: "AI 修复提示词",
			aiPromptHint: "把体检发现整理成一段可直接粘贴给 AI（如本助手）的修复提示词，含路径/约定/优先级，确保 AI 能正确解读并按约定清理。",
			aiPromptGen: "生成提示词",
			aiPromptCopy: "复制",
			aiPromptCopied: "已复制（粘贴给 AI 即可）",
			aiPromptCopyFail: "复制失败，请手工全选复制",
			aiPromptEmpty: "未发现需要 AI 介入的问题（全部 healthy）",
			aiPromptNotGenerated: "点击「生成提示词」把上面的体检发现整理成可粘贴给 AI 的修复说明。",
			back: "返回",
			previewing: "预览中…",
			batchNothingArchivable: "选中的会话里没有可归档的有数据会话（子代理/孤儿/无日志会话不会归档）。",
			batchNothingRestorable: "选中的会话里没有可恢复的已归档会话。",
			purgeNothingNow: "没有可清理的目标（可能在确认期间已消失），未创建新备份。",
			purgeStaleSkipped: "（另有 {n} 个预览目标已不符合清理条件，已跳过）",
			deleteNothingNow: "没有可删除的目标（可能在确认期间已消失或已被恢复），未创建新备份。",
			purgeBreakOrphan: "孤儿",
			retryPlan: "重试获取计划",
			planLoadFailed: "清理计划加载失败：{msg}",
			timeoutRead: "请求超时（{secs} 秒），请刷新后重试",
			timeoutWrite: "写请求超时（{secs} 秒）——宿主可能仍在完成；请先刷新确认结果，再决定是否重试",
			ariaTab: "标签页",
			ariaVisibility: "可见性筛选",
			ariaStatus: "状态筛选",
			ariaSort: "排序方式",
			tooManySelected: "已选 {n} 个，单次最多处理 1000 个，请分批操作。",
		};
		var en = {
			meta: { title: "Session Manager", description: "Check consistency across the three DSH session stores (session dirs / projcache / index), then back up and purge tombstones, stale index entries and archived residue with no session dir." },
			nav: "Sessions",
			refresh: "Refresh",
			checking: "Checking…",
			summaryTitle: "Consistency summary",
			sessionsTitle: "Sessions",
			purgeTitle: "Purge residue",
			status_active: "active",
			status_archived: "archived",
			status_tombstone: "tombstone",
			status_orphan: "orphan",
			status_missing: "stale index",
			status_subagent: "subagent",
			unindexedNotArchivable: "Unindexed subagent/orphan sessions cannot be archived, restored or permanently deleted here",
			residualArchived: "no dir",
			purgeTargets: "purge targets",
			purgeEmpty: "No residue to purge — all three stores agree.",
			purgePlanHint: "Only residue with no session data is purged: tombstones, stale index entries and archived sessions whose session dir is gone. Archived sessions with intact data are never touched. A backup is taken first.",
			purgeOrphans: "Include orphans (data on disk/cache but absent from the index)",
			runPurge: "Purge now",
			purging: "Purging…",
			purgeDone: "Purged {n} residue item(s), freed {size}; backup at {dir}",
			purgeDoneMany: "Purged {n} residue item(s), freed {size}; backed up in {batches} batches, first at {dir}",
			purgePartialFailed: "Purged {n} residue item(s), but a later batch failed: {msg} (backups of completed batches are under {dir})",
			confirmPurge: "Purge {n} residue item(s)? A backup is taken first, but restoring afterwards is manual.",
			error: "Error",
			total: "total",
			reclaimed: "reclaimable",
			activeHint: "Active sessions and archived sessions with intact data are never touched",
			archivedHint: "{n} archived (hidden from the sidebar, data intact — use the 'archived' filter to view or restore)",
			modified: "modified",
			size: "size",
			title: "title",
			status: "status",
			filterAll: "all",
			noSessions: "(no sessions)",
			noMatch: "No sessions match the current filter (try clearing the search or switching filters)",
			clearFilters: "Clear filters",
			tabSessions: "Sessions",
			tabDoctor: "Doctor",
			doctorUnavailable: "Doctor needs tools/workspace-doctor/lib in the workspace (disk/dupe/ref checks).",
			doctorScore: "Health score",
			doctorFindings: "Findings",
			doctorDisk: "Disk usage",
			doctorDupes: "Duplicate files",
			doctorDupesEmpty: "No duplicate files ≥1MiB",
			doctorBroken: "Broken path refs",
			doctorBrokenEmpty: "No broken refs",
			doctorBackups: "Backups",
			doctorTmp: "tmp/ usage",
			doctorSubtitle: "Read-only diagnosis: workspace + DSH sessions & runtime",
			doctorGeneratedAt: "Generated {time}",
			doctorDuration: "{ms} ms",
			doctorGradeExcellent: "Excellent",
			doctorGradeGood: "Good",
			doctorGradeAttention: "Needs attention",
			doctorGradeRisk: "At risk",
			doctorChecks: "Checks",
			doctorOk: "Passed",
			doctorInfo: "Info",
			doctorWarn: "Warnings",
			doctorError: "Errors",
			doctorIssues: "Issues",
			doctorOnlyIssues: "Issues only",
			doctorAreaAll: "All areas",
			doctorSearch: "Search checks or suggestions…",
			doctorNoMatches: "No checks match the current filters",
			doctorAllClean: "All checks passed — no issues found",
			doctorCountShown: "Showing {shown} of {total}",
			doctorLevel_ok: "Passed",
			doctorLevel_info: "Info",
			doctorLevel_warn: "Warning",
			doctorLevel_error: "Error",
			doctorArea_disk: "Disk",
			doctorArea_dupes: "Duplicates",
			doctorArea_docs: "Docs",
			doctorArea_backups: "Backups",
			doctorArea_tmp: "Temp",
			doctorArea_sessions: "Sessions",
			doctorArea_other: "Other",
			doctorSuggestions: "Suggestion",
			doctorSessionTitle: "DSH sessions & runtime",
			doctorSessionNote: "These checks are separate from the workspace health score; read-only, no session data is changed.",
			doctorSessionTotal: "Sessions",
			doctorSessionActive: "Active",
			doctorSessionArchived: "Archived",
			doctorSessionResidual: "Residue",
			doctorSessionOrphan: "Orphans",
			doctorSessionSubagent: "Subagents",
			doctorSessionLive: "Live runtimes",
			doctorSessionLiveArchived: "Archived live",
			doctorSessionPending: "Pending deletes",
			doctorSessionDisk: "Log size",
			doctorSessionCacheMissing: "Cache missing",
			doctorDiskDetail: "Disk usage details",
			doctorTopDirs: "Top folders",
			doctorLargest: "Largest files",
			doctorUsageTitle: "DSH usage overview",
			doctorUsageTokens: "Total tokens",
			doctorUsageDays: "Active days",
			doctorUsageLast: "Last used",
			doctorUsageTopModel: "Top model",
			doctorUsageGoal: "1B token goal",
			doctorUsageUnavailable: "No usage store available",
			doctorBackupsTitle: "Backups & temp",
			doctorStaleBackups: "Stale backups",
			doctorTmpByExt: "tmp/ by type",
			doctorDays: "{n}d",
			doctorIgnoredRefs: "{n} structural ignored refs (listed, not scored)",
			ariaDoctorArea: "Doctor area filter",
			ariaDoctorLevel: "Doctor level filter",
			files: "{n} files",
			archive: "Archive",
			unarchive: "Restore",
			archiving: "Working…",
			deleting: "Deleting…",
			archiveDone: "{op} {n} session(s)",
			archivePartial: "{ok} succeeded, {fail} failed",
			archiveActiveConfirm: "Archiving asks the host to stop this session's running work (stopActivity). Archive \"{title}\"?",
			noArchiveData: "This session has no data left — cannot archive or restore",
			hidden: "archived",
			hiddenHint: "The 'archived' filter lists archived sessions: hidden from the GUI sidebar, data intact. Restore to bring one back.",
			filterVisible: "visible",
			deleteTitle: "Clean up archive",
			deleteHint: "Permanently delete checked archived sessions (session dir + metadata cache + index). Always backs up to workspace/backup/ first.",
			deleteSelectedN: "Delete checked ({n})",
			deletePreview: "Will be permanently deleted:",
			deleteConfirm: "Permanently delete {n} archived session(s)? A backup is taken first, but restoring is manual.",
			deleteSkipped: "({n} unarchived session(s) will be skipped)",
			deleteNothingEligible: "None of the selected sessions is archived; archive them first, or use 'Purge residue'.",
			deleteDone: "Deleted {n} session(s) ({size}); backup at {dir}",
			deleteNothing: "Nothing checked.",
			deferLiveConfirm: "{n} archived session(s) still have a live DSH runtime (just opened or archived; the host keeps the runtime loaded), so they cannot be deleted safely right now. Register them to be deleted automatically on the next DSH start? After you fully quit and reopen DSH, the plugin backs them up and permanently deletes them before the client can reopen the conversation.",
			deferLiveMixedConfirm: "{n} archived session(s) still have a live DSH runtime; {rest} more can be deleted right now. Register the {n} for automatic deletion on the next DSH start and immediately back up and delete the other {rest}?",
			deferLiveDone: "Registered {n} archived session(s): fully quit and reopen DSH to back them up and permanently delete them automatically.",
			deferLiveDoneAndDeleted: "{deferred} archived session(s) registered for deletion on the next start; {deleted} deleted immediately.",
			selectAllShown: "Select all shown",
			searchHint: "Search title or ID (Ctrl+F)",
			sortTime: "Recent",
			sortTitle: "Title",
			sortSize: "Size",
			selHiddenByFilter: "{n} selected item(s) hidden by the current filter",
			dismiss: "Dismiss",
			clearSelection: "Clear",
			selected: "{n} selected",
			purgePreviewShow: "Show targets",
			purgePreviewHide: "Hide targets",
			purgePreviewMore: "… {n} more",
			noLog: "no log",
			hasCache: "cache",
			batchArchiveConfirm: "Archive {n} session(s)? The host will stop running work in them first (stopActivity).",
			copyId: "Copy ID",
			copyIdDone: "Session ID copied",
			copyFail: "Copy failed — select it manually",
			retry: "Retry",
			deleteIndexOnly: "({n} of these were already reclaimed by DSH, leaving only index entries — deleting cleans the index only, no space freed)",
			search: "Search title or ID…",
			batchArchive: "Archive checked",
			batchUnarchive: "Restore checked",
			batchDelete: "Delete checked",
			batchNoop: "Check sessions above, then batch archive / restore / delete here",
			purgeBreakArchived: "archived residue",
			purgeBreakTombstone: "tombstones",
			purgeBreakMissing: "stale index",
			purgeOrphanHint: "{n} orphan session(s) have data but no index entry — enable the switch above to include them",
			subagentHint: "{n} subagent session(s) are continuable child transcripts intentionally outside the sidebar index — not residue, and never touched by cleanup.",
			aiPromptTitle: "AI repair prompt",
			aiPromptHint: "Package findings into a paste-ready repair prompt for an AI (like this assistant), with paths/conventions/priorities.",
			aiPromptGen: "Generate prompt",
			aiPromptCopy: "Copy",
			aiPromptCopied: "Copied (paste it to an AI)",
			aiPromptCopyFail: "Copy failed, select and copy manually",
			aiPromptEmpty: "No issues need AI repair (all healthy)",
			aiPromptBuild: "Below is the health-check report of this workspace. Follow the attached conventions to repair. First list a repair plan (with priorities) and wait for my confirmation before acting:",
			aiPromptNotGenerated: "Click \"Generate prompt\" to turn the findings above into a paste-ready repair brief for an AI.",
			back: "Back",
			previewing: "Previewing…",
			batchNothingArchivable: "None of the selected sessions can be archived (subagent/orphan/no-log sessions are excluded).",
			batchNothingRestorable: "None of the selected sessions is archived with intact data.",
			purgeNothingNow: "Nothing left to purge (targets may have disappeared while confirming); no new backup was created.",
			purgeStaleSkipped: "({n} previewed target(s) no longer qualified and were skipped)",
			deleteNothingNow: "Nothing left to delete (targets may have disappeared or been restored); no new backup was created.",
			purgeBreakOrphan: "orphans",
			retryPlan: "Retry plan",
			planLoadFailed: "Could not load the purge plan: {msg}",
			timeoutRead: "Request timed out after {secs}s; refresh and retry",
			timeoutWrite: "Write request timed out after {secs}s — the host may still finish it; refresh and check the result before retrying",
			ariaTab: "Tabs",
			ariaVisibility: "Visibility filter",
			ariaStatus: "Status filter",
			ariaSort: "Sort order",
			tooManySelected: "{n} selected — at most 1000 per operation; please split the selection.",
		};

		// ---------- scoped CSS（dsw 设计令牌；类名沿用 dsm-sm_* 前缀） ----------
		var CSS = [
			// 容器与滚动
			".dsm-sm-scrollPage{box-sizing:border-box;height:100%;min-height:0;overflow:auto;overscroll-behavior:contain}",
			".dsm-sm-scrollInner{max-width:880px;margin:0 auto;padding:16px 20px 56px}",
			".dsm-sm-page{box-sizing:border-box;color:var(--dsw-alias-label-primary);flex-direction:column;gap:20px;min-width:0;padding:0 0 24px;display:flex;font-size:13px;line-height:1.6}",
			// 顶部工具栏（标签切换 + 全局操作）
			".dsm-sm_toolbar{flex-wrap:wrap;align-items:center;gap:8px;display:flex}",
			".dsm-sm_toolbarSpacer{flex:1 1 auto;min-width:0}",
			".dsm-sm_group{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);border-radius:8px;flex-wrap:wrap;align-items:center;gap:2px;padding:3px;display:inline-flex}",
			".dsm-sm_segItem{border-radius:6px}",
			".dsm-sm_segItem:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
			".dsm-sm_segActive,.dsm-sm_segActive:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}",
			// 提示条
			".dsm-sm_errorBanner{border:1px solid var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-label-primary);border-radius:8px;padding:9px 13px;font-size:12.5px;word-break:break-all}",
			".dsm-sm_okBanner{border:1px solid color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 45%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 10%,transparent);color:var(--dsw-alias-label-primary);border-radius:8px;padding:9px 13px;font-size:12.5px}",
			".dsm-sm_loading{text-align:center;color:var(--dsw-alias-label-tertiary);padding:28px;font-size:13px}",
			".dsm-sm_empty{text-align:center;color:var(--dsw-alias-label-tertiary);border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;padding:22px 16px;font-size:12.5px}",
			// 区块
			".dsm-sm_section{flex-direction:column;gap:10px;min-width:0;display:flex}",
			".dsm-sm_sectionHead{flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;display:flex}",
			".dsm-sm_sectionTitle{color:var(--dsw-alias-label-primary);margin:0;font-size:14px;font-weight:600;letter-spacing:.01em;display:flex;align-items:center;gap:8px}",
			".dsm-sm_sectionCount{color:var(--dsw-alias-label-tertiary);font-weight:400;font-variant-numeric:tabular-nums;font-size:12.5px}",
			// 统计条（替代 6 张大卡）
			".dsm-sm_stats{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:10px;display:flex;flex-wrap:wrap;overflow:hidden}",
			".dsm-sm_stat{flex:1 1 0;min-width:88px;padding:11px 14px;display:flex;flex-direction:column;gap:3px;border-right:1px solid var(--dsw-alias-border-l1)}",
			".dsm-sm_stat:last-child{border-right:none}",
			".dsm-sm_statLabel{color:var(--dsw-alias-label-secondary);font-size:12px;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;display:flex;align-items:center;gap:5px}",
			".dsm-sm_statValue{color:var(--dsw-alias-label-primary);font-weight:600;font-size:17px;line-height:1.1;font-variant-numeric:tabular-nums}",
			".dsm-sm_statValue--muted{color:var(--dsw-alias-label-tertiary);font-weight:500}",
			".dsm-sm_dot{width:6px;height:6px;border-radius:50%;flex:none;display:inline-block}",
			".dsm-sm_dotActive{background:var(--dsw-alias-state-success-primary,#16a34a)}",
			".dsm-sm_dotWarn{background:var(--dsw-alias-state-warn-primary,#d97706)}",
			".dsm-sm_dotMuted{background:var(--dsw-alias-border-l2)}",
			".dsm-sm_dotError{background:var(--dsw-alias-state-error-primary,#b91c1c)}",
			// 卡片（体检页仍在用）
			".dsm-sm_cards{grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:10px;display:grid}",
			".dsm-sm_card{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:10px;flex-direction:column;gap:5px;min-width:0;padding:12px 14px;display:flex}",
			".dsm-sm_cardLabel{color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;overflow:hidden}",
			".dsm-sm_cardValue{color:var(--dsw-alias-label-primary);font-weight:600;font-size:16px;line-height:1.15;font-variant-numeric:tabular-nums}",
			".dsm-sm_cardSub{color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.25;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}",
			// 设置组
			".dsm-sm_prefGroup{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:10px;flex-direction:column;min-width:0;display:flex;overflow:hidden}",
			".dsm-sm_prefRow{align-items:center;gap:12px;padding:10px 14px;display:flex;min-width:0}",
			".dsm-sm_prefRow + .dsm-sm_prefRow{border-top:1px solid var(--dsw-alias-border-l1)}",
			".dsm-sm_prefGrow{flex:1 1 auto;min-width:0}",
			// 开关
			".dsm-sm_switch{cursor:pointer;background:0 0;border:none;flex:none;align-items:center;padding:0;display:inline-flex}",
			".dsm-sm_switchTrack{background:var(--dsw-alias-border-l2);width:38px;height:21px;transition:background-color .14s var(--ds-ease-in-out,ease);border-radius:11px;flex:none;display:inline-block;position:relative}",
			".dsm-sm_switchOn .dsm-sm_switchTrack{background:var(--dsw-alias-state-business-primary,#6da9b4)}",
			".dsm-sm_switchThumb{background:var(--dsw-alias-bg-layer-1);width:17px;height:17px;transition:transform .14s var(--ds-ease-in-out,ease);border-radius:50%;position:absolute;top:2px;left:2px;box-shadow:0 1px 2px rgba(0,0,0,.25)}",
			".dsm-sm_switchOn .dsm-sm_switchThumb{transform:translate(17px)}",
			// 列表与行
			".dsm-sm_list{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:10px;min-width:0;margin:0;padding:0;list-style:none;overflow:hidden}",
			".dsm-sm_listTight{max-height:360px;overflow-y:auto;overflow-x:hidden}",
			".dsm-sm_row{border-bottom:1px solid var(--dsw-alias-border-l1);align-items:center;flex-wrap:wrap;gap:8px;padding:8px 12px;font-size:13px;display:flex;min-width:0;transition:background-color .1s ease}",
			".dsm-sm_row:last-child{border-bottom:none}",
			".dsm-sm_row:hover{background:var(--dsw-alias-interactive-bg-hover)}",
			".dsm-sm_rowHead{flex-wrap:nowrap;background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent);font-size:12px;color:var(--dsw-alias-label-secondary);position:sticky;top:0;z-index:1}",
			".dsm-sm_rowHead:hover{background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent)}",
			".dsm-sm_rowMain{flex-direction:column;gap:2px;min-width:0;flex:1 1 180px;display:flex}",
			".dsm-sm_rowTitle{color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden;line-height:1.35}",
			".dsm-sm_rowSub{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;font-size:11px;min-width:0;overflow:hidden;font-variant-numeric:tabular-nums}",
			".dsm-sm_rowValues{flex-direction:column;flex:none;align-items:flex-end;gap:2px;display:flex}",
			".dsm-sm_rowNum{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap;font-size:12.5px}",
			".dsm-sm_rowNumSub{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;font-size:11px;white-space:nowrap}",
			".dsm-sm_rowActions{flex:none;display:flex;align-items:center;gap:4px;margin-left:auto}",
			// 徽章
			".dsm-sm_badge{border-radius:999px;padding:0 7px;font-size:11px;line-height:17px;white-space:nowrap;flex:none;border:1px solid transparent;font-weight:500}",
			".dsm-sm_bActive{color:var(--dsw-alias-state-success-primary,#16a34a);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#16a34a) 9%,transparent)}",
			".dsm-sm_bWarn{color:var(--dsw-alias-state-warn-primary,#d97706);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#d97706) 9%,transparent)}",
			".dsm-sm_bError{color:var(--dsw-alias-state-error-primary,#b91c1c);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#b91c1c) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#b91c1c) 9%,transparent)}",
			".dsm-sm_bMuted{color:var(--dsw-alias-label-tertiary);border-color:var(--dsw-alias-border-l2)}",
			// 辅助文本
			".dsm-sm_foot{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.5}",
			".dsm-sm_footWarn{color:var(--dsw-alias-state-warn-primary,#d97706)}",
			// 搜索框
			".dsm-sm_search{box-sizing:border-box;flex:1 1 160px;min-width:0;max-width:280px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;color:var(--dsw-alias-label-primary);padding:5px 10px;font-size:12.5px;font-family:inherit;outline:none;transition:border-color .12s ease}",
			".dsm-sm_search::placeholder{color:var(--dsw-alias-label-tertiary)}",
			".dsm-sm_search:focus{border-color:var(--dsw-alias-label-tertiary)}",
			// 复选框
			".dsm-sm_check{flex:none;width:14px;height:14px;margin:0;cursor:pointer;accent-color:var(--dsw-alias-state-business-primary,#6da9b4)}",
			// 批量操作条（有勾选时浮出）
			".dsm-sm_batch{border:1px solid var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#6da9b4) 8%,var(--dsw-alias-bg-layer-1));border-radius:9px;padding:7px 10px;flex-wrap:wrap;align-items:center;gap:8px;display:flex}",
			// 进度条
			".dsm-sm_barWrap{background:var(--dsw-alias-border-l2);border-radius:4px;height:7px;min-width:100px;flex:1 1 auto;overflow:hidden}",
			".dsm-sm_barFill{background:linear-gradient(90deg,var(--dsw-provider-1,#6da9b4),var(--dsw-chart-4,#bb94f6));height:100%;transition:width .3s var(--ds-ease-in-out,ease)}",
			".dsm-sm_barRow{display:flex;align-items:center;gap:8px;min-width:0;flex:1}",
			// 体检 v2
			".dsm-sm_doctorMeta{display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:var(--dsw-alias-label-tertiary);font-size:12px}",
			".dsm-sm_doctorFilters{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
			".dsm-sm_select{box-sizing:border-box;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;color:var(--dsw-alias-label-primary);padding:5px 8px;font-size:12.5px;font-family:inherit;outline:none}",
			".dsm-sm_select:focus{border-color:var(--dsw-alias-label-tertiary)}",
			".dsm-sm_doctorCheck{align-items:flex-start}",
			".dsm-sm_wrapTitle{white-space:normal;overflow:visible;word-break:break-word}",
			".dsm-sm_wrapSub{white-space:normal;overflow:visible;word-break:break-word;line-height:1.45}",
			".dsm-sm_mono{font-family:ui-monospace,Consolas,monospace}",
			".dsm-sm_doctorGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}",
			".dsm-sm_doctorCol{display:flex;flex-direction:column;gap:6px;min-width:0}",
			".dsm-sm_subTitle{margin:0;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-secondary)}",
			".dsm-sm_doctorNote{border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#6da9b4) 7%,var(--dsw-alias-bg-layer-1));border-radius:9px;padding:8px 11px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}",
			// 提示词 textarea
			".dsm-sm_promptText{box-sizing:border-box;width:100%;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;color:var(--dsw-alias-label-primary);padding:10px 12px;font-size:12px;line-height:1.5;font-family:ui-monospace,Consolas,monospace;resize:vertical;outline:none}",
			".dsm-sm_promptText:focus{border-color:var(--dsw-alias-label-tertiary)}",
			// 危险操作按钮配色
			".dsm-sm_danger{color:var(--dsw-alias-state-error-primary,#b91c1c)!important}",
			// 静默刷新进度条（刷新时不闪屏，只在顶部走一条细线）
			".dsm-sm_progress{height:2px;border-radius:1px;background:transparent;overflow:hidden;margin:-6px 0 0}",
			".dsm-sm_progressOn{background:linear-gradient(90deg,transparent,var(--dsw-alias-state-business-primary,#6da9b4),transparent);animation:dsm-sm-slide 1.1s ease-in-out infinite}",
			"@keyframes dsm-sm-slide{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}",
			".dsm-sm_progressTrack{height:2px;overflow:hidden;border-radius:1px}",
			".dsm-sm_progressBar{height:100%;width:40%;background:var(--dsw-alias-state-business-primary,#6da9b4);border-radius:1px;animation:dsm-sm-slide 1.1s ease-in-out infinite}",
			// 排序按钮组（复用 group 外观，但更紧凑）
			".dsm-sm_sortRow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
			".dsm-sm_kbd{border:1px solid var(--dsw-alias-border-l2);border-radius:4px;padding:0 4px;font-size:10.5px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,Consolas,monospace;line-height:15px}",
			".dsm-sm_bannerClose{margin-left:auto;background:none;border:none;cursor:pointer;color:inherit;opacity:.6;padding:0 2px;font-size:14px;line-height:1}",
			".dsm-sm_bannerClose:hover{opacity:1}",
			".dsm-sm_bannerRow{display:flex;align-items:stretch;gap:0}",
			".dsm-sm_bannerRow > .dsm-sm_okBanner,.dsm-sm_bannerRow > .dsm-sm_errorBanner{flex:1 1 auto;min-width:0}",
		].join("");
		var cssTagId = "dsh-session-consistency/panel.css";
		function ensureCss() {
			if (typeof document === "undefined") return;
			if (document.querySelector("style[data-plugin-css=" + JSON.stringify(cssTagId) + "]") === null) {
				var tag = document.createElement("style");
				tag.dataset.plugin = "dsh-session-consistency";
				tag.dataset.pluginCss = cssTagId;
				tag.textContent = CSS;
				document.head.appendChild(tag);
			}
		}

		function fmtBytes(n) {
			if (n == null) return "-";
			var units = ["B", "KB", "MB", "GB"];
			var i = 0, v = n;
			while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
			return (v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)) + " " + units[i];
		}
		function fmtDate(ms) {
			if (ms == null) return "-";
			var d = new Date(ms);
			if (isNaN(d.getTime())) return "-";
			var p = function (x) { return String(x).padStart(2, "0"); };
			return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
		}
		function fmtInt(n) {
			if (n == null || isNaN(n)) return "-";
			return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
		}
		function fmtTokens(n) {
			if (n == null || isNaN(n)) return "-";
			if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
			if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
			if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
			return fmtInt(n);
		}
		function fill(tpl, vars) {
			return String(tpl).replace(/\{(\w+)\}/g, function (_, k) { return vars[k] != null ? String(vars[k]) : "{" + k + "}"; });
		}

		function localeBackLabel() {
			return (typeof navigator !== "undefined" && navigator.language || "zh").startsWith("zh") ? "返回" : "Back";
		}

		function api(path, body, timeoutMs) {
			var init = body !== undefined
				? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
				: {};
			// Reads get 30s, writes (purge/delete backups can be slow) get 180s.
			var ms = timeoutMs || (body !== undefined ? 180000 : 30000);
			var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
			var timer = null;
			if (ctrl) {
				init.signal = ctrl.signal;
				timer = setTimeout(function () { try { ctrl.abort(); } catch { /* ignore */ } }, ms);
			}
			var clear = function () { if (timer !== null) { clearTimeout(timer); timer = null; } };
			return fetch("/session-consistency/api/" + path, init).then(function (r) {
				return r.text().then(function (text) {
					var j = null;
					try { j = text ? JSON.parse(text) : null; }
					catch { throw new Error("invalid JSON response (HTTP " + r.status + ")"); }
					if (!j || !j.ok) {
						var err = new Error((j && j.error && j.error.message) || ("HTTP " + r.status));
						err.status = r.status;
						if (j && j.error && j.error.code != null) err.code = j.error.code;
						if (j && j.error && j.error.details != null) err.details = j.error.details;
						throw err;
					}
					return j.value;
				});
			}).catch(function (e) {
				if (e && e.name === "AbortError") {
					var secs = Math.round(ms / 1000);
					// Aborting fetch only drops this browser connection: a synchronous
					// backup+delete or a multi-item archive on the host keeps running.
					var timeout = new Error(body !== undefined
						? "request timed out after " + secs + "s — a write request may still complete on the host; refresh and check the result before retrying"
						: "request timed out after " + secs + "s");
					timeout.code = "TIMEOUT"; timeout.seconds = secs; timeout.isWrite = body !== undefined;
					throw timeout;
				}
				throw e;
			}).finally(clear);
		}
		function apiErrorText(e, L) {
			if (e && e.code === "TIMEOUT") {
				var tpl = L(e.isWrite ? "timeoutWrite" : "timeoutRead");
				if (tpl && tpl !== "timeoutWrite" && tpl !== "timeoutRead") return fill(tpl, { secs: e.seconds });
			}
			return String(e && e.message || e);
		}

		var STATUS_ORDER = ["active", "archived", "tombstone", "missing", "orphan", "subagent"];
		var STATUS_BADGE = {
			active: "dsm-sm_bActive",
			archived: "dsm-sm_bWarn",
			tombstone: "dsm-sm_bMuted",
			missing: "dsm-sm_bWarn",
			orphan: "dsm-sm_bMuted",
			subagent: "dsm-sm_bMuted",
		};
		var STATUS_TONE = { ok: "dsm-sm_bActive", info: "dsm-sm_bMuted", warn: "dsm-sm_bWarn", error: "dsm-sm_bError" };
		function isUnindexedStatus(status) { return status === "subagent" || status === "orphan"; }
		function displayTitle(s) {
			return s.title || (s.subagent && s.subagent.label) || s.id;
		}
		function emptyPlan() {
			return { targets: [], totals: { sessions: 0, diskBytes: 0, breakdown: { archived: 0, tombstone: 0, missing: 0, orphan: 0 } } };
		}
		function normalizePlan(p) {
			return p && p.nothingToDo ? emptyPlan() : p;
		}

		/** 把体检报告整理成可直接粘贴给 AI 的修复提示词（零依赖、纯文本） */
		function buildDoctorPrompt(r, L) {
			if (!r || typeof r !== "object") return "";
			var out = [];
			out.push("【背景】请修复一个 DSH 工作区（Windows）的体检问题。工作区根：" + (r.workspace || "（当前目录）"));
			out.push("【约定】删除/移动前必须先备份到 `backup/`；`tmp/` 可清空；中文文件名脚本统一 UTF-8；不要绕过 DSH 宿主内存态手工改写会话索引或直接删会话文件；完成后重跑体检验证。");
			if (r.score != null) {
				var scoreLine = "【健康分】" + r.score + " / 100";
				if (r.summary && r.summary.total != null) {
					scoreLine += "（共 " + r.summary.total + " 项：通过 " + (r.summary.ok || 0) + " / 提示 " + (r.summary.info || 0) + " / 警告 " + (r.summary.warn || 0) + " / 错误 " + (r.summary.error || 0) + "）";
				}
				out.push(scoreLine);
			}
			var checks = [];
			if (Array.isArray(r.checks) && r.checks.length) checks = r.checks.slice();
			else {
				if (Array.isArray(r.findings)) checks = checks.concat(r.findings);
				if (r.sessionHealth && Array.isArray(r.sessionHealth.checks)) checks = checks.concat(r.sessionHealth.checks);
			}
			var issues = checks.filter(function (c) { return c && (c.level === "warn" || c.level === "error"); });
			var infos = checks.filter(function (c) { return c && c.level === "info"; });
			var oks = checks.filter(function (c) { return c && c.level === "ok"; });
			if (issues.length) {
				out.push("【优先处理：警告/错误】");
				for (var i = 0; i < issues.length; i++) {
					var c = issues[i];
					var line = "- [" + String(c.level || "").toUpperCase() + "][" + (c.area || "other") + "] " + (c.message || "");
					if (c.suggestion) line += "\n  建议：" + c.suggestion;
					if (c.details && Array.isArray(c.details.ids) && c.details.ids.length) line += "\n  ID：" + c.details.ids.join(", ");
					out.push(line);
				}
			} else out.push("【优先处理：警告/错误】无");
			if (infos.length) {
				out.push("【提示项】");
				for (var j = 0; j < infos.length; j++) {
					var ci = infos[j];
					var infoLine = "- [" + (ci.area || "other") + "] " + (ci.message || "");
					if (ci.suggestion) infoLine += "\n  建议：" + ci.suggestion;
					out.push(infoLine);
				}
			}
			if (oks.length) out.push("【通过项】" + oks.length + " 项通过（无需处理）");
			if (r.sessionHealth && r.sessionHealth.summary) {
				var sh = r.sessionHealth.summary;
				out.push("【会话健康】" + String(r.sessionHealth.level || "ok").toUpperCase()
					+ "；会话 " + (sh.total != null ? sh.total : "-")
					+ "（活跃 " + (sh.active != null ? sh.active : "-")
					+ " / 已归档 " + (sh.archived != null ? sh.archived : "-")
					+ " / 残留 " + (sh.residual != null ? sh.residual : ((sh.tombstone || 0) + (sh.missing || 0)))
					+ " / 孤儿 " + (sh.orphan != null ? sh.orphan : "-")
					+ " / 子代理 " + (sh.subagent != null ? sh.subagent : "-") + "）"
					+ "；内存运行时 " + (sh.liveCount != null ? sh.liveCount : "未知")
					+ "（已归档驻留 " + (sh.liveArchived != null ? sh.liveArchived : "-") + "）"
					+ "；待延迟删除 " + (sh.pendingDeletes != null ? sh.pendingDeletes : "-")
					+ "；日志占用 " + fmtBytes(sh.onDiskBytes || 0));
			}
			if (r.disk && r.disk.totalBytes != null) {
				out.push("【磁盘】" + fmtBytes(r.disk.totalBytes) + "（" + (r.disk.totalFiles || 0) + " 个文件）");
				if (Array.isArray(r.disk.topDirs) && r.disk.topDirs.length) {
					out.push("  顶层目录 Top：" + r.disk.topDirs.slice(0, 5).map(function (d) { return d.dir + " " + fmtBytes(d.bytes); }).join("；"));
				}
				if (Array.isArray(r.disk.largest) && r.disk.largest.length) {
					out.push("  最大文件 Top：" + r.disk.largest.slice(0, 5).map(function (f) { return f.rel + " " + fmtBytes(f.size); }).join("；"));
				}
				if (Array.isArray(r.disk.errors) && r.disk.errors.length) out.push("  遍历错误：" + r.disk.errors.length + " 个路径（权限/占用）");
			}
			if (r.dupes && r.dupes.groupCount > 0) {
				out.push("【重复文件】" + r.dupes.groupCount + " 组，可释放 " + fmtBytes(r.dupes.wastedTotal || 0) + "：");
				for (const g of (r.dupes.groups || []).slice(0, 20)) out.push("- " + g.count + "× " + fmtBytes(g.size) + "： " + (g.files || []).join(" 与 "));
			}
			if (r.docs && r.docs.brokenCount > 0) {
				out.push("【失效路径引用】" + r.docs.brokenCount + " 条：");
				for (const b of (r.docs.broken || []).slice(0, 30)) out.push("- " + b.ref + "  ←  " + b.doc);
			}
			if (r.docs && r.docs.ignoredCount > 0) out.push("【结构性忽略引用】" + r.docs.ignoredCount + " 条（列出但不计分，不要为了分数掩盖真实断链）");
			if (r.backups && r.backups.exists) {
				out.push("【备份清单】");
				for (const e of (r.backups.entries || []).slice(0, 20)) out.push("- " + (e.name || e) + (e.bytes ? "  " + fmtBytes(e.bytes) : ""));
				if (Array.isArray(r.backups.stale) && r.backups.stale.length) {
					out.push("【超龄备份】" + r.backups.stale.length + " 项超过 30 天未更新：" + r.backups.stale.slice(0, 10).map(function (e) { return e.name + "（" + (e.daysOld != null ? e.daysOld : "?") + " 天）"; }).join("；"));
				}
			}
			if (r.tmp) {
				out.push("【tmp/】" + fmtBytes(r.tmp.bytes) + "（" + (r.tmp.files || 0) + " 个文件，可清空）");
				if (Array.isArray(r.tmp.byExt) && r.tmp.byExt.length) out.push("  构成 Top：" + r.tmp.byExt.slice(0, 5).map(function (x) { return x.ext + " " + fmtBytes(x.bytes); }).join("；"));
			}
			if (r.usage && r.usage.available && r.usage.grand) {
				out.push("【DSH 用量】累计 " + fmtTokens(r.usage.grand.tokens) + " tokens（" + (r.usage.grand.requests || 0) + " 次请求 / " + (r.usage.activeDays || 0) + " 个活跃日）；主表 " + (r.usage.table || "-"));
				if (Array.isArray(r.usage.byModel) && r.usage.byModel.length) {
					out.push("  模型 Top：" + r.usage.byModel.slice(0, 3).map(function (m) { return (m.provider || "?") + "/" + (m.model || "?") + " " + fmtTokens(m.tokens); }).join("；"));
				}
			}
			out.push("【要求】先列修复计划（按优先级：错误/警告 → 提示项 → 空间优化），逐项引用报告中的路径/ID/证据并解释每一步的风险（特别是不可恢复操作）；删除/移动/清理前必须先备份，会话相关操作不要手工删文件或绕过宿主内存态，优先使用 dsh-session-consistency 的归档/清理/延迟删除能力；完成后重跑体检验证。等我确认后再动手。若有工作区特定的约定（如索引一致性、锁具占用），请指出来再执行。");
			return out.join("\n");
		}

		function Card(label, value, sub) {
			return React.createElement("div", { className: "dsm-sm_card" },
				React.createElement("div", { className: "dsm-sm_cardLabel" }, label),
				React.createElement("div", { className: "dsm-sm_cardValue" }, value),
				sub != null && React.createElement("div", { className: "dsm-sm_cardSub" }, sub));
		}

		function Switch(props) {
			return React.createElement("button", {
				type: "button", role: "switch", "aria-checked": props.checked, disabled: props.disabled === true,
				"aria-label": props.label || props["aria-label"] || undefined,
				className: clsx("dsm-sm_switch", props.checked && "dsm-sm_switchOn"),
				onClick: function () { if (props.disabled !== true) props.onChange(!props.checked); },
			},
				React.createElement("span", { className: "dsm-sm_switchTrack" },
					React.createElement("span", { className: "dsm-sm_switchThumb" })));
		}

		/** Unique area list of a Doctor report, tolerating old/partial shapes. */
		function collectDoctorAreas(r) {
			var checks = [];
			if (r && Array.isArray(r.checks) && r.checks.length) checks = r.checks.slice();
			else if (r) {
				if (Array.isArray(r.findings)) checks = checks.concat(r.findings);
				if (r.sessionHealth && Array.isArray(r.sessionHealth.checks)) checks = checks.concat(r.sessionHealth.checks);
			}
			var out = [];
			for (var i = 0; i < checks.length; i++) {
				var area = String((checks[i] && checks[i].area) || "other");
				if (out.indexOf(area) === -1) out.push(area);
			}
			return out;
		}

		/** 体检标签页 */
		function DoctorTab(props) {
			var L = props.L;
			var loadingPair = React.useState(true);
			var errorPair = React.useState(null);
			var reportPair = React.useState(null);
			var promptPair = React.useState("");
			var copyPair = React.useState(null);
			var levelFilterPair = React.useState("all");
			var areaFilterPair = React.useState("all");
			var queryPair = React.useState("");
			var seqPair = React.useState(function () { return { n: 0 }; });
			var seq = seqPair[0];
			var loading = loadingPair[0], setLoading = loadingPair[1];
			var error = errorPair[0], setError = errorPair[1];
			var report = reportPair[0], setReport = reportPair[1];
			var prompt = promptPair[0], setPrompt = promptPair[1];
			var copyMsg = copyPair[0], setCopyMsg = copyPair[1];
			var levelFilter = levelFilterPair[0], setLevelFilter = levelFilterPair[1];
			var areaFilter = areaFilterPair[0], setAreaFilter = areaFilterPair[1];
			var query = queryPair[0], setQuery = queryPair[1];

			var load = React.useCallback(function () {
				setLoading(true); setError(null);
				// A generated prompt is a snapshot of an older report; never let
				// "Copy" hand the AI stale findings after a refresh.
				setPrompt(""); setCopyMsg(null);
				var my = ++seq.n;
				api("doctor").then(function (r) {
					if (my !== seq.n) return;
					setReport(r); setLoading(false);
					// Keep an explicit area filter only while it still exists in the
					// refreshed report; otherwise clear the state, not just the view,
					// so it cannot silently re-apply on a later refresh.
					var nextAreas = collectDoctorAreas(r);
					setAreaFilter(function (prev) {
						return prev !== "all" && nextAreas.indexOf(prev) === -1 ? "all" : prev;
					});
				}).catch(function (e) {
					if (my !== seq.n) return;
					setError(apiErrorText(e, L)); setLoading(false);
				});
			}, []);
			React.useEffect(function () { load(); }, [load]);

			var generatePrompt = function () {
				setPrompt(buildDoctorPrompt(report, L));
				setCopyMsg(null);
			};
			var copyPrompt = function () {
				var text = prompt || buildDoctorPrompt(report, L);
				if (!text.trim()) return;
				if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
					navigator.clipboard.writeText(text).then(function () { setCopyMsg({ ok: true, text: L("aiPromptCopied") }); })
						.catch(function () { setCopyMsg({ ok: false, text: L("aiPromptCopyFail") }); });
				} else {
					setCopyMsg({ ok: false, text: L("aiPromptCopyFail") });
				}
			};

			if (loading) return React.createElement("div", { className: "dsm-sm_loading" }, L("checking"));
			var doctorLibHint = error && /workspace-doctor|workspace root not found|not found under/i.test(error);
			if (error) return React.createElement("div", null,
				React.createElement("div", { className: "dsm-sm_errorBanner", role: "alert" }, L("error") + ": " + error),
				React.createElement("div", { className: "dsm-sm_toolbar" },
					React.createElement(Button, { size: "sm", variant: "primary", onClick: load }, L("retry"))),
				doctorLibHint && React.createElement("div", { className: "dsm-sm_foot" }, L("doctorUnavailable")));

			// Tolerate partial / old workspace-doctor report shapes: cli report.json
			// and pre-v2 payloads can omit derived counts or arrays. Never render
			// "undefined"/NaN or call .map on a missing field.
			var disk = report.disk || { totalBytes: 0, totalFiles: 0 };
			var rawDupes = report.dupes || {};
			var dupeGroups = Array.isArray(rawDupes.groups) ? rawDupes.groups : [];
			var dupes = Object.assign({}, rawDupes, {
				groups: dupeGroups,
				groupCount: typeof rawDupes.groupCount === "number" ? rawDupes.groupCount : dupeGroups.length,
				wastedTotal: typeof rawDupes.wastedTotal === "number" ? rawDupes.wastedTotal : 0,
			});
			var rawDocs = report.docs || {};
			var brokenDocs = Array.isArray(rawDocs.broken) ? rawDocs.broken : [];
			var docs = Object.assign({}, rawDocs, {
				broken: brokenDocs,
				brokenCount: typeof rawDocs.brokenCount === "number" ? rawDocs.brokenCount : brokenDocs.length,
				ignoredCount: typeof rawDocs.ignoredCount === "number" ? rawDocs.ignoredCount : (Array.isArray(rawDocs.ignored) ? rawDocs.ignored.length : 0),
			});
			var rawBackups = report.backups || {};
			var backupEntries = Array.isArray(rawBackups.entries) ? rawBackups.entries : [];
			var backups = Object.assign({ exists: false, totalBytes: 0 }, rawBackups, {
				entries: backupEntries,
				stale: Array.isArray(rawBackups.stale) ? rawBackups.stale : [],
				totalBytes: typeof rawBackups.totalBytes === "number" ? rawBackups.totalBytes : 0,
			});
			var tmp = report.tmp ? Object.assign({ exists: false, bytes: 0, files: 0 }, report.tmp, {
				byExt: Array.isArray(report.tmp.byExt) ? report.tmp.byExt : [],
			}) : null;
			var scoreNum = typeof report.score === "number" ? report.score : 0;
			var scoreText = (typeof report.score === "number" ? report.score : "-") + " / 100";
			var gradeKey = scoreNum >= 90 ? "doctorGradeExcellent" : scoreNum >= 75 ? "doctorGradeGood" : scoreNum >= 60 ? "doctorGradeAttention" : "doctorGradeRisk";
			var grade = L(gradeKey);
			var tone = scoreNum >= 90 ? "dsm-sm_bActive" : scoreNum >= 75 ? "dsm-sm_bActive" : scoreNum >= 60 ? "dsm-sm_bWarn" : "dsm-sm_bError";
			var levelLabel = function (level) {
				var key = "doctorLevel_" + String(level || "info");
				var v = L(key);
				return v === key ? String(level || "") : v;
			};
			var areaLabel = function (area) {
				var a = String(area || "other");
				var key = "doctorArea_" + a;
				var v = L(key);
				return v === key ? a : v;
			};

			var checks = [];
			if (Array.isArray(report.checks) && report.checks.length) checks = report.checks.slice();
			else {
				if (Array.isArray(report.findings)) {
					checks = checks.concat(report.findings.map(function (f, i) {
						return {
							id: f.id || ("finding-" + (i + 1)), area: f.area, level: f.level, message: f.message,
							suggestion: f.suggestion, details: f.details,
						};
					}));
				}
				if (report.sessionHealth && Array.isArray(report.sessionHealth.checks)) checks = checks.concat(report.sessionHealth.checks);
			}
			var levelCounts = { ok: 0, info: 0, warn: 0, error: 0 };
			var areaList = [];
			for (var ci = 0; ci < checks.length; ci++) {
				var lv = checks[ci] && checks[ci].level;
				if (lv === "ok" || lv === "info" || lv === "warn" || lv === "error") levelCounts[lv] += 1;
				var ar = String((checks[ci] && checks[ci].area) || "other");
				if (areaList.indexOf(ar) === -1) areaList.push(ar);
			}
			var effectiveArea = areaFilter !== "all" && areaList.indexOf(areaFilter) === -1 ? "all" : areaFilter;
			var q = String(query || "").trim().toLowerCase();
			var filtered = checks.filter(function (c) {
				var lvl = c && c.level;
				if (levelFilter === "issues") { if (lvl !== "warn" && lvl !== "error") return false; }
				else if (levelFilter !== "all" && lvl !== levelFilter) return false;
				var a = String((c && c.area) || "other");
				if (effectiveArea !== "all" && a !== effectiveArea) return false;
				if (q) {
					var ids = c && c.details && Array.isArray(c.details.ids) ? c.details.ids.join(" ") : "";
					var hay = String((c && c.message) || "") + " " + String((c && c.suggestion) || "") + " " + a + " " + areaLabel(a) + " " + ids;
					if (hay.toLowerCase().indexOf(q) === -1) return false;
				}
				return true;
			});
			var hasActiveFilters = levelFilter !== "all" || effectiveArea !== "all" || q !== "";
			var clearDoctorFilters = function () { setLevelFilter("all"); setAreaFilter("all"); setQuery(""); };
			var levelFilters = [
				["all", L("filterAll"), checks.length],
				["issues", L("doctorOnlyIssues"), levelCounts.warn + levelCounts.error],
				["ok", L("doctorOk"), levelCounts.ok],
				["info", L("doctorInfo"), levelCounts.info],
				["warn", L("doctorWarn"), levelCounts.warn],
				["error", L("doctorError"), levelCounts.error],
			];
			var stat = function (label, value) {
				return React.createElement("div", { className: "dsm-sm_stat" },
					React.createElement("div", { className: "dsm-sm_statLabel" }, label),
					React.createElement("div", { className: "dsm-sm_statValue" }, value));
			};
			var metaBits = [];
			if (report.generatedAt) {
				var ts = new Date(report.generatedAt).getTime();
				if (!isNaN(ts)) metaBits.push(fill(L("doctorGeneratedAt"), { time: fmtDate(ts) }));
			}
			if (report.durationMs != null && !isNaN(report.durationMs)) metaBits.push(fill(L("doctorDuration"), { ms: Math.round(report.durationMs) }));
			var hasOpenItems = checks.some(function (c) { return c && c.level && c.level !== "ok"; });

			var sessionSection = null;
			if (report.sessionHealth && report.sessionHealth.summary) {
				var sh = report.sessionHealth.summary;
				sessionSection = React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorSessionTitle")),
						React.createElement("span", { className: clsx("dsm-sm_badge", STATUS_TONE[report.sessionHealth.level] || "dsm-sm_bMuted") }, levelLabel(report.sessionHealth.level || "ok"))),
					React.createElement("div", { className: "dsm-sm_doctorNote" }, L("doctorSessionNote")),
					React.createElement("div", { className: "dsm-sm_stats" },
						stat(L("doctorSessionTotal"), fmtInt(sh.total)),
						stat(L("doctorSessionActive"), fmtInt(sh.active)),
						stat(L("doctorSessionArchived"), fmtInt(sh.archived)),
						stat(L("doctorSessionResidual"), fmtInt(sh.residual != null ? sh.residual : (sh.tombstone || 0) + (sh.missing || 0))),
						stat(L("doctorSessionOrphan"), fmtInt(sh.orphan)),
						stat(L("doctorSessionSubagent"), fmtInt(sh.subagent)),
						stat(L("doctorSessionLive"), sh.liveCount == null ? "-" : fmtInt(sh.liveCount)),
						stat(L("doctorSessionLiveArchived"), fmtInt(sh.liveArchived || 0)),
						stat(L("doctorSessionPending"), sh.pendingDeletes == null ? "-" : fmtInt(sh.pendingDeletes)),
						stat(L("doctorSessionDisk"), fmtBytes(sh.onDiskBytes || 0)),
						stat(L("doctorSessionCacheMissing"), fmtInt(sh.cacheMissing || 0))));
			}

			var diskDetail = null;
			if ((Array.isArray(disk.topDirs) && disk.topDirs.length) || (Array.isArray(disk.largest) && disk.largest.length)) {
				diskDetail = React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorDiskDetail"))),
					React.createElement("div", { className: "dsm-sm_doctorGrid" },
						Array.isArray(disk.topDirs) && disk.topDirs.length > 0 && React.createElement("div", { className: "dsm-sm_doctorCol" },
							React.createElement("h4", { className: "dsm-sm_subTitle" }, L("doctorTopDirs")),
							React.createElement("div", { className: "dsm-sm_list" }, disk.topDirs.slice(0, 6).map(function (d, i) {
								return React.createElement("div", { key: i, className: "dsm-sm_row" },
									React.createElement("div", { className: "dsm-sm_rowMain" }, React.createElement("div", { className: "dsm-sm_rowTitle" }, d.dir)),
									React.createElement("div", { className: "dsm-sm_rowValues" },
										React.createElement("span", { className: "dsm-sm_rowNum" }, fmtBytes(d.bytes)),
										React.createElement("span", { className: "dsm-sm_rowNumSub" }, fill(L("files"), { n: fmtInt(d.files || 0) }))));
							}))),
						Array.isArray(disk.largest) && disk.largest.length > 0 && React.createElement("div", { className: "dsm-sm_doctorCol" },
							React.createElement("h4", { className: "dsm-sm_subTitle" }, L("doctorLargest")),
							React.createElement("div", { className: "dsm-sm_list" }, disk.largest.slice(0, 6).map(function (f, i) {
								return React.createElement("div", { key: i, className: "dsm-sm_row" },
									React.createElement("div", { className: "dsm-sm_rowMain" }, React.createElement("div", { className: "dsm-sm_rowTitle" }, f.rel)),
									React.createElement("div", { className: "dsm-sm_rowValues" }, React.createElement("span", { className: "dsm-sm_rowNum" }, fmtBytes(f.size))));
							})))));
			}

			var usageSection = null;
			if (report.usage) {
				var u = report.usage;
				usageSection = React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorUsageTitle"))),
					!u.available
						? React.createElement("div", { className: "dsm-sm_empty" }, L("doctorUsageUnavailable"))
						: React.createElement("div", null,
							React.createElement("div", { className: "dsm-sm_stats" },
								stat(L("doctorUsageTokens"), u.grand ? fmtTokens(u.grand.tokens) : "-"),
								stat(L("doctorUsageDays"), fmtInt(u.activeDays || 0)),
								stat(L("doctorUsageLast"), u.lastSeen ? fmtDate(u.lastSeen) : "-"),
								stat(L("doctorUsageTopModel"), u.byModel && u.byModel[0] ? String(u.byModel[0].model || u.byModel[0].provider || "-") : "-"),
								stat(L("doctorUsageGoal"), u.goalPct != null ? (u.goalPct * 100).toFixed(1) + "%" : "-")),
							u.byModel && u.byModel.length > 0 && React.createElement("div", { className: "dsm-sm_list" }, u.byModel.slice(0, 3).map(function (m, i) {
								return React.createElement("div", { key: i, className: "dsm-sm_row" },
									React.createElement("div", { className: "dsm-sm_rowMain" },
										React.createElement("div", { className: "dsm-sm_rowTitle" }, (m.provider || "?") + " / " + (m.model || "?")),
										React.createElement("div", { className: "dsm-sm_rowSub" }, fmtInt(m.requests || 0) + " req · " + fmtInt(m.turns || 0) + " turns")),
									React.createElement("div", { className: "dsm-sm_rowValues" }, React.createElement("span", { className: "dsm-sm_rowNum" }, fmtTokens(m.tokens))));
							}))));
			}

			var staleBackups = Array.isArray(backups.stale) ? backups.stale : [];
			var tmpExt = tmp && Array.isArray(tmp.byExt) ? tmp.byExt : [];
			var backupTmpSection = (staleBackups.length > 0 || tmpExt.length > 0)
				? React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorBackupsTitle"))),
					React.createElement("div", { className: "dsm-sm_doctorGrid" },
						staleBackups.length > 0 && React.createElement("div", { className: "dsm-sm_doctorCol" },
							React.createElement("h4", { className: "dsm-sm_subTitle" }, L("doctorStaleBackups")),
							React.createElement("div", { className: "dsm-sm_list" }, staleBackups.slice(0, 6).map(function (b, i) {
								return React.createElement("div", { key: i, className: "dsm-sm_row" },
									React.createElement("div", { className: "dsm-sm_rowMain" },
										React.createElement("div", { className: "dsm-sm_rowTitle" }, b.name),
										React.createElement("div", { className: "dsm-sm_rowSub" }, fill(L("doctorDays"), { n: b.daysOld != null ? b.daysOld : "?" }))),
									React.createElement("div", { className: "dsm-sm_rowValues" }, React.createElement("span", { className: "dsm-sm_rowNum" }, fmtBytes(b.bytes || 0))));
							}))),
						tmpExt.length > 0 && React.createElement("div", { className: "dsm-sm_doctorCol" },
							React.createElement("h4", { className: "dsm-sm_subTitle" }, L("doctorTmpByExt")),
							React.createElement("div", { className: "dsm-sm_list" }, tmpExt.slice(0, 6).map(function (x, i) {
								return React.createElement("div", { key: i, className: "dsm-sm_row" },
									React.createElement("div", { className: "dsm-sm_rowMain" }, React.createElement("div", { className: "dsm-sm_rowTitle dsm-sm_mono" }, x.ext)),
									React.createElement("div", { className: "dsm-sm_rowValues" },
										React.createElement("span", { className: "dsm-sm_rowNum" }, fmtBytes(x.bytes || 0)),
										React.createElement("span", { className: "dsm-sm_rowNumSub" }, fill(L("files"), { n: fmtInt(x.count || 0) }))));
							})))))
				: null;

			return React.createElement("div", { className: "dsm-sm_section" },
				React.createElement("div", { className: "dsm-sm_doctorMeta" },
					React.createElement("span", null, L("doctorSubtitle")),
					metaBits.map(function (b, i) { return React.createElement("span", { key: i }, "· " + b); })),
				// 分数卡 + 概览卡
				React.createElement("div", { className: "dsm-sm_cards" },
					Card(L("doctorScore"), scoreText, grade + (report.workspace ? " · " + report.workspace : "")),
					Card(L("doctorDisk"), fmtBytes(disk.totalBytes), fill(L("files"), { n: fmtInt(disk.totalFiles) })),
					Card(L("doctorDupes"), String(dupes.groupCount), dupes.wastedTotal ? fmtBytes(dupes.wastedTotal) : null),
					Card(L("doctorBroken"), String(docs.brokenCount), docs.refCount != null ? (docs.refCount - docs.brokenCount) + " / " + docs.refCount : null),
					tmp && Card(L("doctorTmp"), fmtBytes(tmp.bytes), tmp.files != null ? fill(L("files"), { n: fmtInt(tmp.files) }) : null),
					backups && backups.exists && Card(L("doctorBackups"), String((backups.entries || []).length), fmtBytes(backups.totalBytes))),
				// 体检概览统计条
				React.createElement("div", { className: "dsm-sm_stats", role: "group", "aria-label": L("doctorChecks") },
					stat(L("doctorChecks"), fmtInt(checks.length)),
					stat(L("doctorOk"), fmtInt(levelCounts.ok)),
					stat(L("doctorInfo"), fmtInt(levelCounts.info)),
					stat(L("doctorWarn"), fmtInt(levelCounts.warn)),
					stat(L("doctorError"), fmtInt(levelCounts.error)),
					stat(L("doctorIssues"), fmtInt(levelCounts.warn + levelCounts.error))),
				sessionSection,
				// 统一检查项（工作区 findings + 会话专项），可筛选
				React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorFindings")),
						React.createElement(Button, { size: "sm", variant: "ghost", onClick: load }, L("refresh"))),
					React.createElement("div", { className: "dsm-sm_doctorFilters" },
						React.createElement("div", { className: "dsm-sm_group", role: "group", "aria-label": L("ariaDoctorLevel") },
							levelFilters.map(function (f) {
								return React.createElement(Button, {
									key: f[0], size: "sm", variant: "ghost",
									className: clsx("dsm-sm_segItem", levelFilter === f[0] && "dsm-sm_segActive"),
									"aria-pressed": levelFilter === f[0],
									onClick: function () { setLevelFilter(f[0]); },
								}, f[1] + " (" + f[2] + ")");
							})),
						React.createElement("select", {
							className: "dsm-sm_select", "aria-label": L("ariaDoctorArea"), value: effectiveArea,
							onChange: function (e) { setAreaFilter(e && e.target ? e.target.value : "all"); },
						},
							React.createElement("option", { value: "all" }, L("doctorAreaAll")),
							areaList.map(function (a) { return React.createElement("option", { key: a, value: a }, areaLabel(a)); })),
						React.createElement("input", {
							type: "search", className: "dsm-sm_search", "aria-label": L("doctorSearch"),
							placeholder: L("doctorSearch"), value: query,
							onChange: function (e) { setQuery(e && e.target ? e.target.value : ""); },
						}),
						hasActiveFilters && React.createElement(Button, { size: "sm", variant: "ghost", onClick: clearDoctorFilters }, L("clearFilters"))),
					React.createElement("div", { className: "dsm-sm_foot" }, fill(L("doctorCountShown"), { shown: filtered.length, total: checks.length })),
					filtered.length === 0
						? React.createElement("div", { className: "dsm-sm_empty" }, checks.length === 0 ? L("doctorAllClean") : L("doctorNoMatches"))
						: React.createElement("div", { className: "dsm-sm_list" }, filtered.map(function (c, i) {
							return React.createElement("div", { key: c.id || i, className: "dsm-sm_row dsm-sm_doctorCheck" },
								React.createElement("span", { className: clsx("dsm-sm_badge", STATUS_TONE[c.level] || "dsm-sm_bMuted") }, levelLabel(c.level)),
								React.createElement("div", { className: "dsm-sm_rowMain" },
									React.createElement("div", { className: "dsm-sm_rowTitle dsm-sm_wrapTitle" }, c.message || ""),
									c.suggestion && React.createElement("div", { className: "dsm-sm_rowSub dsm-sm_wrapSub" }, L("doctorSuggestions") + "：" + c.suggestion),
									c.details && Array.isArray(c.details.ids) && c.details.ids.length > 0 && React.createElement("div", { className: "dsm-sm_foot dsm-sm_mono" }, c.details.ids.slice(0, 3).join(", ") + (c.details.ids.length > 3 ? " …" : ""))),
								React.createElement("div", { className: "dsm-sm_rowValues" },
									React.createElement("span", { className: "dsm-sm_badge dsm-sm_bMuted" }, areaLabel(c.area))));
						}))),
				diskDetail,
				// 重复文件
				React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" }, React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorDupes"))),
					dupes.groupCount === 0
						? React.createElement("div", { className: "dsm-sm_empty" }, L("doctorDupesEmpty"))
						: React.createElement("div", { className: "dsm-sm_list" }, dupes.groups.map(function (g, i) {
							return React.createElement("div", { key: i, className: "dsm-sm_row" },
								React.createElement("div", { className: "dsm-sm_rowMain" }, g.files.map(function (p, j) {
									return React.createElement("div", { key: j, className: j === 0 ? "dsm-sm_rowTitle" : "dsm-sm_rowSub" }, p);
								})),
								React.createElement("div", { className: "dsm-sm_rowValues" },
									React.createElement("span", { className: "dsm-sm_rowNum" }, fmtBytes(g.wasted)),
									React.createElement("span", { className: "dsm-sm_rowNumSub" }, fmtBytes(g.size) + " × " + g.count)));
						}))),
				// 失效引用
				React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" }, React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("doctorBroken") + " (" + docs.brokenCount + ")")),
					docs.brokenCount === 0
						? React.createElement("div", { className: "dsm-sm_empty" }, L("doctorBrokenEmpty"))
						: React.createElement("div", { className: "dsm-sm_list" }, docs.broken.map(function (b, i) {
							return React.createElement("div", { key: i, className: "dsm-sm_row" },
								React.createElement("div", { className: "dsm-sm_rowMain" },
									React.createElement("div", { className: "dsm-sm_rowTitle" }, b.ref),
									React.createElement("div", { className: "dsm-sm_rowSub" }, b.doc)));
						})),
					docs.ignoredCount > 0 && React.createElement("div", { className: "dsm-sm_foot" }, fill(L("doctorIgnoredRefs"), { n: docs.ignoredCount }))),
				backupTmpSection,
				usageSection,
				// AI 修复提示词（把体检发现整理成可直接粘贴给 AI 的修复提示词）
				React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" }, L("aiPromptTitle")),
						React.createElement("div", { className: "dsm-sm_toolbar" },
							React.createElement(Button, { size: "sm", variant: "ghost", onClick: generatePrompt }, L("aiPromptGen")),
							prompt && React.createElement(Button, { size: "sm", variant: "primary", onClick: copyPrompt }, L("aiPromptCopy")))),
					React.createElement("div", { className: "dsm-sm_foot" }, L("aiPromptHint")),
					copyMsg && React.createElement("div", {
						className: copyMsg.ok ? "dsm-sm_okBanner" : "dsm-sm_errorBanner",
						role: copyMsg.ok ? "status" : "alert",
					}, copyMsg.text),
					prompt
						? React.createElement("textarea", {
							readOnly: true, value: prompt, rows: 12, className: "dsm-sm_promptText",
							"aria-label": L("aiPromptTitle"),
						})
						: React.createElement("div", { className: "dsm-sm_empty" },
							hasOpenItems ? L("aiPromptNotGenerated") : L("aiPromptEmpty"))));
		}

		function SessionConsistencyPanel(props) {
			var t = props && typeof props.t === "function" ? props.t : function (k) { return k; };
			var hostT = props && typeof props.t === "function" ? props.t : null;
			var locale = (typeof navigator !== "undefined" && navigator.language || "zh").startsWith("zh") ? zh : en;
			var L = function (k) {
				// The host locale is authoritative when present (the slot injects t).
				// navigator.language is only a fallback for standalone/mock rendering.
				if (hostT) {
					var hv = hostT(k);
					// DSH's bound t() returns the key itself for missing entries, but
					// some valid English strings equal their key (e.g. "total",
					// "hidden"). Trust any non-empty string from a real host t; both
					// registered dictionaries are complete, so this cannot drop a
					// translation in favour of navigator.language half-way through.
					if (typeof hv === "string" && hv !== "") return hv;
					if (hv && typeof hv === "object" && hv.title) return hv.title;
				}
				var v = locale[k];
				if (v == null) return t(k);
				return typeof v === "string" ? v : (v.title || k);
			};

			ensureCss();

			var loadingPair = React.useState(true);   // 首次加载（会渲染整页 loading）
			var refreshingPair = React.useState(false); // 后续静默刷新（保留旧数据 + 顶部细进度条）
			var errorPair = React.useState(null);
			var reportPair = React.useState(null);
			var planPair = React.useState(null);
			var planLoadingPair = React.useState(false);
			var planErrorPair = React.useState(null);
			var busyPair = React.useState(false);
			var messagePair = React.useState(null);
			var msgSeqPair = React.useState(function () { return { n: 0 }; });
			var msgSeq = msgSeqPair[0];
			var filterPair = React.useState("all");
			var orphansPair = React.useState(false);
			var tabPair = React.useState("sessions");
			// Monotonic request counters: a slow status/plan response must not
			// overwrite data from a newer request. Stored in a stable object so
			// incrementing does not trigger a render by itself.
			var seqPair = React.useState(function () { return { refresh: 0, plan: 0 }; });
			var seq = seqPair[0];
			// Stable latest-value box for includeOrphans: refresh() is a long-lived
			// callback, but every status+plan pair it fetches must use the switch
			// value at request time (GET /plan never includes orphans).
			var orphansRefPair = React.useState(function () { return { current: false }; });
			var orphansRef = orphansRefPair[0];
			var previewPair = React.useState(false);
			var showTargets = previewPair[0], setShowTargets = previewPair[1];

			var loading = loadingPair[0], setLoading = loadingPair[1];
			var refreshing = refreshingPair[0], setRefreshing = refreshingPair[1];
			var error = errorPair[0], setError = errorPair[1];
			var report = reportPair[0], setReport = reportPair[1];
			var plan = planPair[0], setPlan = planPair[1];
			var planLoading = planLoadingPair[0], setPlanLoading = planLoadingPair[1];
			var planError = planErrorPair[0], setPlanError = planErrorPair[1];
			var busy = busyPair[0], setBusy = busyPair[1];
			var message = messagePair[0], setMessage = messagePair[1];
			// Each notification gets a fresh object/id, so repeating the same text
			// (e.g. copying two IDs) restarts the 4.5s timer instead of inheriting
			// the previous timer's remaining lifetime.
			var notify = function (text) { msgSeq.n += 1; setMessage({ text: String(text), id: msgSeq.n }); };
			var filter = filterPair[0], setFilter = filterPair[1];
			var includeOrphans = orphansPair[0], setIncludeOrphans = orphansPair[1];
			var tab = tabPair[0], setTab = tabPair[1];
			orphansRef.current = includeOrphans;

			// silent=true：保留现有列表与成功提示，仅顶部细进度条（归档/删除后用它，避免整页闪 loading）
			// 注意：静默刷新不得清 message——否则刚设置的成功提示会立刻被抹掉。
			var refresh = React.useCallback(function (silent) {
				var isSilent = silent === true;
				if (isSilent) setRefreshing(true);
				else { setLoading(true); setMessage(null); setError(null); }
				var my = ++seq.refresh;
				var myPlan = ++seq.plan; // a later plan request (e.g. toggling orphans) supersedes this one
				var withOrphans = orphansRef.current === true;
				setPlanLoading(true); setPlanError(null);
				// POST /purge without apply is the dry-run plan; unlike GET /plan it honours orphans.
				// Keep status and plan independent: a plan failure must not discard a fresh
				// session list, and a stale plan must never stay executable after a failure.
				var statusReq = api("status").then(function (rep) {
					if (my !== seq.refresh) return; // stale response
					setReport(rep);
					if (rep && rep.summary && rep.summary.orphan === 0 && orphansRef.current) {
						orphansRef.current = false; setIncludeOrphans(false);
					}
					setSel(function (prev) {
						var live = {};
						for (var i = 0; i < rep.sessions.length; i++) live[rep.sessions[i].id] = rep.sessions[i].status;
						var next = {}; var changed = false;
						for (var k in prev) {
							if (prev[k] && live[k] !== undefined && !isUnindexedStatus(live[k])) next[k] = true;
							else if (prev[k]) changed = true;
						}
						return changed ? next : prev;
					});
					setLoading(false);
				}).catch(function (e) {
					if (my !== seq.refresh) return;
					setError(apiErrorText(e, L)); setLoading(false);
				});
				var planReq = api("purge", { orphans: withOrphans }).then(function (p) {
					if (myPlan !== seq.plan) return;
					setPlan(normalizePlan(p)); setPlanError(null);
				}).catch(function (e) {
					if (myPlan !== seq.plan) return;
					setPlan(null); setPlanError(apiErrorText(e, L));
				}).finally(function () {
					if (myPlan === seq.plan) setPlanLoading(false);
				});
				Promise.allSettled([statusReq, planReq]).then(function () {
					if (my !== seq.refresh) return;
					setLoading(false); setRefreshing(false);
				});
			}, []);

			React.useEffect(function () { refresh(); }, [refresh]);

			// 成功提示 4.5s 后自动消失（错误保留，需用户看见）
			React.useEffect(function () {
				if (!message) return undefined;
				var timer = setTimeout(function () { setMessage(null); }, 4500);
				return function () { clearTimeout(timer); };
			}, [message]);

			// Ctrl+F / ⌘F 聚焦搜索框（仅在会话标签页生效）
			React.useEffect(function () {
				if (typeof document === "undefined" || typeof document.addEventListener !== "function") return undefined;
				var onKey = function (e) {
					if (!e || !(e.ctrlKey || e.metaKey) || String(e.key).toLowerCase() !== "f") return;
					var box = document.getElementById("dsm-sm-search");
					if (!box) return;
					e.preventDefault();
					if (typeof box.focus === "function") box.focus();
					if (typeof box.select === "function") box.select();
				};
				document.addEventListener("keydown", onKey);
				return function () { document.removeEventListener("keydown", onKey); };
			}, []);

			var refreshPlan = React.useCallback(function (orphans) {
				var my = ++seq.plan;
				setPlanLoading(true); setPlanError(null);
				api("purge", { orphans: !!orphans }).then(function (p) {
					if (my !== seq.plan) return;
					setPlan(normalizePlan(p));
				}).catch(function (e) {
					if (my !== seq.plan) return;
					setPlan(null);
					setPlanError(apiErrorText(e, L));
				}).finally(function () {
					if (my === seq.plan) setPlanLoading(false);
				});
			}, []);

			var runPurge = function () {
				if (anyMutationBusy || planLoading || !plan) return;
				// Bind the confirmation to the concrete previewed target ids. The host
				// intersects them with a fresh plan at apply time, so residue created
				// after this preview can never be swept up by the same confirmation.
				var targetIds = (plan.targets || []).map(function (t) { return t.id; });
				if (targetIds.length === 0) return;
				var n = targetIds.length;
				if (typeof window !== "undefined" && window.confirm && !window.confirm(fill(L("confirmPurge"), { n: n }))) return;
				// Apply in bounded batches so a plan with thousands of residue ids
				// never hits the request-body limit. Each batch still carries only
				// concrete previewed ids and is intersected with a fresh host plan.
				var chunks = [];
				for (var ci = 0; ci < targetIds.length; ci += 1000) chunks.push(targetIds.slice(ci, ci + 1000));
				var totals = { purged: 0, diskBytes: 0, skippedPreview: 0, backups: [] };
				var runChunk = function (index) {
					if (index >= chunks.length) return Promise.resolve();
					return api("purge", { apply: true, orphans: includeOrphans, ids: chunks[index] }).then(function (result) {
						if (result) {
							if (result.purged > 0) {
								totals.purged += result.purged;
								totals.diskBytes += result.diskBytes || 0;
								if (result.backupDir) totals.backups.push(result.backupDir);
							}
							if (result.skippedPreview > 0) totals.skippedPreview += result.skippedPreview;
						}
						return runChunk(index + 1);
					});
				};
				setBusy(true); setMessage(null); setError(null);
				runChunk(0).then(function () {
					if (totals.purged > 0) {
						var tpl = totals.backups.length > 1 ? L("purgeDoneMany") : L("purgeDone");
						var msg = fill(tpl, { n: totals.purged, size: fmtBytes(totals.diskBytes), batches: totals.backups.length, dir: totals.backups[0] || "backup/" });
						if (totals.skippedPreview > 0) msg += " " + fill(L("purgeStaleSkipped"), { n: totals.skippedPreview });
						notify(msg);
					} else {
						notify(L("purgeNothingNow"));
					}
					// The orphan opt-in is per-operation; do not leave it armed for future runs.
					orphansRef.current = false; setIncludeOrphans(false);
					refresh(true);
				}).catch(function (e) {
					if (totals.purged > 0) {
						setError(fill(L("purgePartialFailed"), { n: totals.purged, msg: apiErrorText(e, L), dir: totals.backups[0] || "backup/" }));
						orphansRef.current = false; setIncludeOrphans(false);
						refresh(true);
					} else {
						setError(apiErrorText(e, L));
					}
				}).finally(function () { setBusy(false); });
			};

			// 归档管理（归档 = GUI 隐藏；恢复 = 重新显示；走宿主官方 RPC）
			// 活跃会话（本会话/运行中）会被宿主拒绝归档——面板明确提示而非静默失败
			var archBusyPair = React.useState(null); // 正在处理的会话 id
			var archBusy = archBusyPair[0], setArchBusy = archBusyPair[1];
			var setArchived = function (s) {
				if (anyMutationBusy) return;
				if (!s.onDisk) { setError(L("noArchiveData")); return; }
				var hide = !s.hidden;
				var doIt = function () {
					setError(null); setMessage(null);
					setArchBusy(s.id);
					api("archive", { ids: [s.id], hide: hide }).then(function (r) {
						var results = r.results || [];
						var okCount = results.filter(function (x) { return x.ok; }).length;
						var failures = results.filter(function (x) { return !x.ok; });
						if (okCount === 0 && failures.length) {
							setError(String(failures[0].error || "archive failed"));
						} else {
							notify(fill(L("archiveDone"), { op: hide ? L("archive") : L("unarchive"), n: okCount }));
							if (failures.length) {
								setError(fill(L("archivePartial"), { ok: okCount, fail: failures.length }) + ": " + String(failures[0].error || ""));
							}
						}
						refresh(true);
					}).catch(function (e) {
						setError(apiErrorText(e, L));
					}).finally(function () { setArchBusy(null); });
				};
				if (hide && typeof window !== "undefined" && window.confirm) {
					var title = displayTitle(s);
					if (!window.confirm(fill(L("archiveActiveConfirm"), { title: title }))) return;
				}
				doIt();
			};

			// 选择/永久删除（仅归档会话）
			var selPair = React.useState({}); // id -> true
			var sel = selPair[0], setSel = selPair[1];
			var delBusyPair = React.useState(false);
			var delBusy = delBusyPair[0], setDelBusy = delBusyPair[1];
			var delApplyingPair = React.useState(false);
			var delApplying = delApplyingPair[0], setDelApplying = delApplyingPair[1];
			var selIds = Object.keys(sel).filter(function (k) { return sel[k]; });
			var toggleSel = function (id) {
				if (anyMutationBusy) return;
				var next = {}; for (var k in sel) next[k] = sel[k];
				next[id] = !next[id]; setSel(next);
			};
			var copyId = function (id) {
				var text = String(id);
				if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
					navigator.clipboard.writeText(text).then(function () { notify(L("copyIdDone")); })
						.catch(function () { setError(L("copyFail")); });
				} else {
					setError(L("copyFail"));
				}
			};
			var runDelete = function () {
				if (anyMutationBusy) return;
				if (selIds.length === 0) { setError(L("deleteNothing")); return; }
				if (selIds.length > 1000) { setError(fill(L("tooManySelected"), { n: selIds.length })); return; }
				setDelBusy(true); setDelApplying(false); setMessage(null); setError(null);
				var previewedIds = [];
				// 先 dry-run 拿到真正可删的数量与跳过原因，再让用户确认——否则“选了 5 个、删了 0 个”
				// 只能事后看到，而且确认框里的数字是假的。
				var requested = selIds.slice(); // snapshot: UI is locked while busy, and apply only uses the previewed ids
				api("delete", { ids: requested }).then(function (preview) {
					var targets = (preview && preview.targets) || [];
					var targetIds = targets.map(function (t) { return t.id; });
					previewedIds = targetIds.slice();
					var n = targets.length;
					var skipped = ((preview && preview.skipped) || []).length;
					if (n === 0) {
						setError(skipped ? L("deleteNothingEligible") : L("deleteNothing"));
						return null;
					}
					var text = fill(L("deleteConfirm"), { n: n }) + (skipped ? " " + fill(L("deleteSkipped"), { n: skipped }) : "");
					if (typeof window !== "undefined" && window.confirm && !window.confirm(text)) return null;
					// Only ids shown in the dry-run preview are sent to apply. If a previewed
					// archived session was unarchived meanwhile the server skips it; a session
					// that was skipped in the preview can never be added to this deletion.
					setDelApplying(true);
					return api("delete", { ids: targetIds, apply: true }).then(function (r) {
						if (r && r.deleted > 0) {
							notify(fill(L("deleteDone"), { n: r.deleted, size: fmtBytes(r.diskBytes || 0), dir: r.backupDir || "backup/" }));
							setSel({});
						} else {
							// No backup was created for a nothing-to-do result; never claim one.
							notify(L("deleteNothingNow"));
						}
						refresh(true);
					});
				}).catch(function (e) {
					// Archived sessions can still be live in the running host (for example the
					// conversation restored at startup). Do not bypass the guard: offer to
					// register those ids for backup-first deletion on the next DSH start.
					var liveIds = e && e.code === "LIVE_SESSIONS" && e.details && Array.isArray(e.details.ids)
						? e.details.ids.filter(function (id) { return typeof id === "string"; })
						: [];
					if (liveIds.length === 0 || typeof window === "undefined" || typeof window.confirm !== "function") {
						setError(apiErrorText(e, L));
						return null;
					}
					// Re-send the full previewed set: the host deletes cold targets now
					// (backup first) and queues only the live archived targets, so a
					// confirmed mixed batch is not left half-done without notice.
					var allTargetIds = previewedIds.length > 0 ? previewedIds : liveIds;
					var coldCount = Math.max(0, allTargetIds.length - liveIds.length);
					var confirmText = coldCount > 0
						? fill(L("deferLiveMixedConfirm"), { n: liveIds.length, rest: coldCount })
						: fill(L("deferLiveConfirm"), { n: liveIds.length });
					if (!window.confirm(confirmText)) {
						setError(apiErrorText(e, L));
						return null;
					}
					return api("delete", { ids: allTargetIds, apply: true, deferLive: true }).then(function (r) {
						var deferred = (r && r.deferred) || 0;
						var deleted = (r && r.deleted) || 0;
						if (deferred > 0 && deleted > 0) {
							notify(fill(L("deferLiveDoneAndDeleted"), { deferred: deferred, deleted: deleted }));
						} else if (deferred > 0) {
							notify(fill(L("deferLiveDone"), { n: deferred }));
						} else if (deleted > 0) {
							notify(fill(L("deleteDone"), { n: deleted, size: fmtBytes(r.diskBytes || 0), dir: r.backupDir || "backup/" }));
						} else {
							notify(L("deleteNothingNow"));
						}
						// Match the normal delete success path: once anything was handled,
						// clear the selection (targets skipped as no longer eligible are
						// removed from the list on refresh anyway).
						if (deferred + deleted > 0) setSel({});
						refresh(true);
					}).catch(function (e2) { setError(apiErrorText(e2, L)); });
				})
					.finally(function () { setDelBusy(false); setDelApplying(false); });
			};

			// 批量归档/恢复（对当前勾选集）
			var batchBusyPair = React.useState(false);
			var batchBusy = batchBusyPair[0], setBatchBusy = batchBusyPair[1];
			// One mutating operation at a time: checkboxes, archive/restore, delete and
			// purge are all disabled while any request is in flight.
			var anyMutationBusy = busy || delBusy || batchBusy || archBusy !== null;
			var batchSetArchived = function (hide) {
				if (anyMutationBusy) return;
				if (selIds.length === 0) return;
				// Batch actions must apply the same eligibility rules as the row
				// buttons: subagent/orphan/no-log rows never enter archive/restore.
				var eligible = selIds.filter(function (id) {
					var s = sessionById[id];
					if (!s || !s.onDisk || isUnindexedStatus(s.status)) return false;
					return hide ? !s.hidden : s.hidden === true;
				});
				if (eligible.length === 0) {
					setError(L(hide ? "batchNothingArchivable" : "batchNothingRestorable"));
					return;
				}
				if (eligible.length > 1000) { setError(fill(L("tooManySelected"), { n: eligible.length })); return; }
				if (hide && typeof window !== "undefined" && window.confirm && !window.confirm(fill(L("batchArchiveConfirm"), { n: eligible.length }))) return;
				setBatchBusy(true); setMessage(null); setError(null);
				api("archive", { ids: eligible, hide: hide }).then(function (r) {
					var results = r.results || [];
					var okCount = results.filter(function (x) { return x.ok; }).length;
					var failures = results.filter(function (x) { return !x.ok; });
					if (okCount === 0 && failures.length) {
						setError(String(failures[0].error || "archive failed"));
					} else {
						notify(fill(L("archiveDone"), { op: hide ? L("archive") : L("unarchive"), n: okCount }));
						if (failures.length) {
							setError(fill(L("archivePartial"), { ok: okCount, fail: failures.length }) + ": " + String(failures[0].error || ""));
						}
					}
					refresh(true);
				}).catch(function (e) { setError(apiErrorText(e, L)); })
					.finally(function () { setBatchBusy(false); });
			};
			var toggleAllShown = function () {
				if (anyMutationBusy) return;
				var next = {}; for (var k in sel) next[k] = sel[k];
				// All filtered rows are rendered now. Subagent/orphan rows stay
				// read-only: they are not workspace members.
				var visible = shown.filter(function (s) { return !isUnindexedStatus(s.status); });
				var allChecked = visible.length > 0 && visible.every(function (s) { return next[s.id]; });
				for (const s of visible) next[s.id] = !allChecked;
				setSel(next);
			};

			var summary = report && report.summary;
			var sessions = (report && report.sessions) || [];
			var sessionById = {};
			for (var si = 0; si < sessions.length; si++) sessionById[sessions[si].id] = sessions[si];
			// 三维过滤：status × visibility × 文本搜索（标题/ID）+ 排序
			var visPair = React.useState("all");
			var vis = visPair[0], setVis = visPair[1];
			var queryPair = React.useState("");
			var query = queryPair[0], setQuery = queryPair[1];
			var sortPair = React.useState("time");
			var sortBy = sortPair[0], setSortBy = sortPair[1];
			var q = String(query || "").trim().toLowerCase();
			var shown = sessions.filter(function (s) {
				if (filter !== "all" && s.status !== filter) return false;
				if (vis === "visible" && s.hidden) return false;
				if (vis === "hidden" && !s.hidden) return false;
				if (q) {
					var hay = (String(displayTitle(s)) + " " + String(s.id) + " " + (s.workspaceTitles || []).join(" ")).toLowerCase();
					if (!hay.includes(q)) return false;
				}
				return true;
			});
			// 排序（稳定）：时间倒序 / 标题 / 体积
			if (sortBy === "title") {
				shown = shown.slice().sort(function (a, b) {
					return String(displayTitle(a)).localeCompare(String(displayTitle(b)), "zh");
				});
			} else if (sortBy === "size") {
				shown = shown.slice().sort(function (a, b) { return (b.diskSize || 0) - (a.diskSize || 0); });
			}
			// 已勾选但被过滤掉的数量（提示用户）
			var selHiddenByFilter = selIds.filter(function (id) {
				return !shown.some(function (s) { return s.id === id; });
			}).length;
			var hiddenCount = sessions.filter(function (s) { return s.hidden; }).length;
			// 已被 DSH 回收数据、仅剩索引残留的隐藏会话（missing/tombstone）
			var indexOnlyHidden = sessions.filter(function (s) { return s.hidden && !s.onDisk && !s.inCache; }).length;

			// 仅首次加载（尚无 report）才整页 loading；静默刷新保留列表，不打断滚动与阅读
			if (loading && !report) return React.createElement("div", { className: "dsm-sm_loading" }, L("checking"));

			// 标签切换（会话 / 体检）——官方 segmented control 形状
			var TABS = [["sessions", L("tabSessions")], ["doctor", L("tabDoctor")]];
			var toolbar = React.createElement("div", { className: "dsm-sm_toolbar" },
				React.createElement("div", { className: "dsm-sm_group", role: "group", "aria-label": L("ariaTab") },
					TABS.map(function (pair) {
						return React.createElement(Button, {
							key: pair[0], size: "sm", variant: "ghost",
							className: clsx("dsm-sm_segItem", tab === pair[0] && "dsm-sm_segActive"),
							"aria-pressed": tab === pair[0],
							onClick: function () { setTab(pair[0]); },
						}, pair[1]);
					})),
				React.createElement("div", { className: "dsm-sm_toolbarSpacer" }));

			// 静默刷新进度条（首次加载时整页 loading，不显示）
			var progressBar = refreshing && React.createElement("div", { className: "dsm-sm_progressTrack" },
				React.createElement("div", { className: "dsm-sm_progressBar" }));

			var tabBody;
			if (tab === "doctor") {
				tabBody = React.createElement(DoctorTab, { L: L });
			} else if (!report && error) {
				// Initial load failed: do not render the "no sessions" empty state as
				// if the workspace were empty. Show the real error and a retry action.
				tabBody = React.createElement("div", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_errorBanner", role: "alert" }, L("error") + ": " + error),
					React.createElement("div", { className: "dsm-sm_toolbar" },
						React.createElement(Button, { size: "sm", variant: "primary", onClick: function () { refresh(); } }, L("retry"))));
			} else {
				// ===== 会话标签页 =====
				var hasVisible = shown.length > 0;
				var selectableShown = shown.filter(function (s) { return !isUnindexedStatus(s.status); });
				var allShownChecked = selectableShown.length > 0 && selectableShown.every(function (s) { return !!sel[s.id]; });
				var someShownChecked = selectableShown.some(function (s) { return !!sel[s.id]; });

				// 统计条：总数 + 五种状态（用色点 + 数字，替代 6 张大卡）
				var statDot = { active: "dsm-sm_dotActive", archived: "dsm-sm_dotWarn", tombstone: "dsm-sm_dotMuted", missing: "dsm-sm_dotWarn", orphan: "dsm-sm_dotMuted", subagent: "dsm-sm_dotMuted" };
				var statsBar = summary && React.createElement("div", { className: "dsm-sm_stats" },
					React.createElement("div", { className: "dsm-sm_stat" },
						React.createElement("div", { className: "dsm-sm_statLabel" }, L("total")),
						React.createElement("div", { className: "dsm-sm_statValue" }, fmtInt(summary.total || 0))),
					STATUS_ORDER.map(function (k) {
						var n = summary[k] != null ? summary[k] : 0;
						return React.createElement("div", { key: k, className: "dsm-sm_stat" },
							React.createElement("div", { className: "dsm-sm_statLabel" },
								React.createElement("span", { className: clsx("dsm-sm_dot", statDot[k] || "dsm-sm_dotMuted") }),
								L("status_" + k)),
							React.createElement("div", { className: clsx("dsm-sm_statValue", n === 0 && "dsm-sm_statValue--muted") }, fmtInt(n)));
					}));
				// 归档不是“残留”：单独解释一句，避免用户以为已归档会话会被清理
				var archivedNote = summary && summary.archived > 0 && React.createElement("div", { className: "dsm-sm_foot" },
					fill(L("archivedHint"), { n: summary.archived }));
				// Subagents are intentionally unindexed child transcripts: explain, never count as residue.
				var subagentNote = summary && summary.subagent > 0 && React.createElement("div", { className: "dsm-sm_foot" },
					fill(L("subagentHint"), { n: summary.subagent }));

				// 清理卡（只清残留：墓碑 / 陈旧索引 / 缺会话目录的归档；孤儿可选）
				var purgeBd = plan && plan.totals && plan.totals.breakdown;
				var purgeBdText = "";
				if (purgeBd) {
					var bdParts = [];
					if (purgeBd.archived) bdParts.push(L("purgeBreakArchived") + " " + purgeBd.archived);
					if (purgeBd.tombstone) bdParts.push(L("purgeBreakTombstone") + " " + purgeBd.tombstone);
					if (purgeBd.missing) bdParts.push(L("purgeBreakMissing") + " " + purgeBd.missing);
					if (purgeBd.orphan) bdParts.push(L("purgeBreakOrphan") + " " + purgeBd.orphan);
					purgeBdText = bdParts.join(" · ");
				}
				var orphanCount = summary ? summary.orphan : 0;
				var hasPurgeTargets = !!(plan && plan.targets && plan.targets.length);
				var purgeTargets = (plan && plan.targets) || [];
				// 只有孤儿、没有墓碑/陈旧索引时，也要能把「连同孤儿」开关露出来
				var showPurgeGroup = hasPurgeTargets || orphanCount > 0 || includeOrphans;
				var showPurgeCard = !!(plan || planLoading || planError || orphanCount > 0 || includeOrphans);
				var purgeLoadingRow = planLoading && React.createElement("div", { className: "dsm-sm_prefRow" },
					React.createElement("span", { className: "dsm-sm_foot", role: "status" }, L("checking")));
				var purgeErrorRow = planError && React.createElement("div", { className: "dsm-sm_prefRow" },
					React.createElement("span", { className: clsx("dsm-sm_foot", "dsm-sm_footWarn"), role: "alert" }, fill(L("planLoadFailed"), { msg: planError })),
					React.createElement(Button, { size: "sm", variant: "ghost", onClick: function () { refreshPlan(orphansRef.current === true); } }, L("retryPlan")));
				var purgeCard = showPurgeCard && React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" },
							L("purgeTitle"),
							plan && plan.totals && plan.totals.sessions ? React.createElement("span", { className: "dsm-sm_sectionCount" }, String(plan.totals.sessions)) : null),
						hasPurgeTargets && !planLoading && React.createElement("div", { className: "dsm-sm_toolbar" },
							React.createElement(Button, { size: "sm", variant: "ghost", onClick: function () { setShowTargets(!showTargets); } },
								showTargets ? L("purgePreviewHide") : L("purgePreviewShow")))),
					(!showPurgeGroup && plan && !planLoading && !planError)
						? React.createElement("div", { className: "dsm-sm_empty" }, L("purgeEmpty"))
						: React.createElement("div", { className: "dsm-sm_prefGroup" },
							hasPurgeTargets && React.createElement("div", { className: "dsm-sm_prefRow" },
								React.createElement("div", { className: "dsm-sm_prefGrow" },
									React.createElement("div", null, L("purgeTargets") + " " + String(plan.totals ? plan.totals.sessions : 0)),
									purgeBdText && React.createElement("div", { className: "dsm-sm_foot" }, purgeBdText),
									React.createElement("div", { className: "dsm-sm_foot" }, L("reclaimed") + " " + fmtBytes(plan.totals ? plan.totals.diskBytes : 0))),
								React.createElement(Button, { size: "sm", variant: "primary", disabled: anyMutationBusy || planLoading || !!planError, onClick: runPurge },
									busy ? L("purging") : L("runPurge"))),
							orphanCount > 0 && React.createElement("div", { className: "dsm-sm_prefRow" },
								React.createElement(Switch, {
									checked: includeOrphans, disabled: anyMutationBusy || planLoading, label: L("purgeOrphans"),
									"aria-label": L("purgeOrphans"),
									onChange: function (v) {
										orphansRef.current = v === true;
										setIncludeOrphans(v === true);
										setPlan(null); // old plan belongs to the previous switch value; never confirm/apply it
										refreshPlan(v === true);
									},
								}),
								React.createElement("span", { className: "dsm-sm_prefGrow" }, L("purgeOrphans"))),
							orphanCount > 0 && !includeOrphans && React.createElement("div", { className: "dsm-sm_prefRow" },
								React.createElement("span", { className: clsx("dsm-sm_foot", "dsm-sm_footWarn") }, fill(L("purgeOrphanHint"), { n: orphanCount }))),
							purgeLoadingRow,
							purgeErrorRow,
							React.createElement("div", { className: "dsm-sm_prefRow" },
								React.createElement("span", { className: "dsm-sm_foot" }, L("purgePlanHint")))),
					// 目标预览：清理会永久删除文件，先让用户看到具体是哪几个会话
					showTargets && !planLoading && purgeTargets.length > 0 && React.createElement("div", { className: clsx("dsm-sm_list", "dsm-sm_listTight") },
						purgeTargets.slice(0, 20).map(function (t) {
							// Older hosts (0.1.2) do not send hasLog; fall back to diskSize.
							var hasLog = t.hasLog === undefined ? t.diskSize != null : t.hasLog === true;
							return React.createElement("div", { key: t.id, className: "dsm-sm_row" },
								React.createElement("span", { className: clsx("dsm-sm_badge", STATUS_BADGE[t.status] || "dsm-sm_bMuted") }, L("status_" + t.status)),
								React.createElement("div", { className: "dsm-sm_rowMain" },
									React.createElement("div", { className: "dsm-sm_rowTitle" }, t.title || t.id),
									React.createElement("div", { className: "dsm-sm_rowSub" }, t.id)),
								React.createElement("div", { className: "dsm-sm_rowValues" },
									React.createElement("span", { className: "dsm-sm_rowNum" }, hasLog ? fmtBytes(t.diskSize) : L("noLog")),
									t.cacheFile && React.createElement("span", { className: "dsm-sm_rowNumSub" }, L("hasCache"))));
						}),
						purgeTargets.length > 20 && React.createElement("div", { className: clsx("dsm-sm_row", "dsm-sm_foot") },
							fill(L("purgePreviewMore"), { n: purgeTargets.length - 20 }))));

				var archivableSelCount = selIds.filter(function (id) {
					var s = sessionById[id];
					return !!(s && s.onDisk && !isUnindexedStatus(s.status) && !s.hidden);
				}).length;
				var restorableSelCount = selIds.filter(function (id) {
					var s = sessionById[id];
					return !!(s && s.onDisk && !isUnindexedStatus(s.status) && s.hidden === true);
				}).length;
				// 会话列表（统一列表：三维过滤 + 内联归档/删除；隐藏会话直接在这里勾选删除，不再单列一份）
				var listSection = React.createElement("section", { className: "dsm-sm_section" },
					React.createElement("div", { className: "dsm-sm_sectionHead" },
						React.createElement("h3", { className: "dsm-sm_sectionTitle" },
							L("sessionsTitle"),
							React.createElement("span", { className: "dsm-sm_sectionCount" }, fmtInt(shown.length) + " / " + fmtInt(sessions.length))),
						React.createElement("div", { className: "dsm-sm_toolbar" },
							React.createElement(Button, { size: "sm", variant: "ghost", onClick: refresh }, L("refresh")))),
					// 过滤器行：可见性 + 状态 + 搜索
					React.createElement("div", { className: "dsm-sm_toolbar" },
						React.createElement("div", { className: "dsm-sm_group", role: "group", "aria-label": L("ariaVisibility") },
							[["all", L("filterAll")], ["visible", L("filterVisible")], ["hidden", L("hidden")]].map(function (pair) {
								return React.createElement(Button, {
									key: pair[0], size: "sm", variant: "ghost",
									className: clsx("dsm-sm_segItem", vis === pair[0] && "dsm-sm_segActive"),
									"aria-pressed": vis === pair[0],
									onClick: function () { setVis(pair[0]); },
								}, pair[1] + (pair[0] === "hidden" && hiddenCount ? " (" + hiddenCount + ")" : ""));
							})),
						React.createElement("div", { className: "dsm-sm_group", role: "group", "aria-label": L("ariaStatus") },
							["all"].concat(STATUS_ORDER).map(function (k) {
								return React.createElement(Button, {
									key: k, size: "sm", variant: "ghost",
									className: clsx("dsm-sm_segItem", filter === k && "dsm-sm_segActive"),
									"aria-pressed": filter === k,
									onClick: function () { setFilter(k); },
								}, (k === "all" ? L("filterAll") : L("status_" + k)) + (k !== "all" && summary && summary[k] ? " (" + summary[k] + ")" : ""));
							})),
						React.createElement("input", {
							type: "search",
							id: "dsm-sm-search",
							className: "dsm-sm_search",
							placeholder: L("searchHint"),
							"aria-label": L("search"),
							value: query,
							onChange: function (e) { setQuery((e && e.target && e.target.value) || ""); },
							onKeyDown: function (e) {
								if (e && e.key === "Escape") { setQuery(""); }
							},
						}),
						// 排序切换
						React.createElement("div", { className: "dsm-sm_group", role: "group", "aria-label": L("ariaSort") },
							[["time", L("sortTime")], ["title", L("sortTitle")], ["size", L("sortSize")]].map(function (pair) {
								return React.createElement(Button, {
									key: pair[0], size: "sm", variant: "ghost",
									className: clsx("dsm-sm_segItem", sortBy === pair[0] && "dsm-sm_segActive"),
									"aria-pressed": sortBy === pair[0],
									onClick: function () { setSortBy(pair[0]); },
								}, pair[1]);
							}))),
					// 上下文提示（仅在相关视图出现）
					vis === "hidden" && React.createElement("div", { className: "dsm-sm_foot" }, L("hiddenHint")),
					indexOnlyHidden > 0 && React.createElement("div", { className: clsx("dsm-sm_foot", "dsm-sm_footWarn") },
						fill(L("deleteIndexOnly"), { n: indexOnlyHidden })),
					// 批量操作条（有勾选时浮出）
					selIds.length > 0 && React.createElement("div", { className: "dsm-sm_batch" },
						React.createElement("span", { className: "dsm-sm_foot" }, fill(L("selected"), { n: selIds.length })),
						selHiddenByFilter > 0 && React.createElement("span", { className: clsx("dsm-sm_foot", "dsm-sm_footWarn") },
							"（" + fill(L("selHiddenByFilter"), { n: selHiddenByFilter }) + "）"),
						React.createElement(Button, { size: "sm", variant: "ghost", disabled: anyMutationBusy || archivableSelCount === 0, onClick: function () { batchSetArchived(true); } },
							batchBusy ? L("archiving") : L("batchArchive")),
						React.createElement(Button, { size: "sm", variant: "ghost", disabled: anyMutationBusy || restorableSelCount === 0, onClick: function () { batchSetArchived(false); } },
							L("batchUnarchive")),
						React.createElement(Button, { size: "sm", variant: "ghost", className: "dsm-sm_danger", disabled: anyMutationBusy, onClick: runDelete },
							delBusy ? (delApplying ? L("deleting") : L("previewing")) : L("batchDelete")),
						React.createElement("div", { className: "dsm-sm_toolbarSpacer" }),
						React.createElement(Button, { size: "sm", variant: "ghost", disabled: anyMutationBusy, onClick: function () { setSel({}); } }, L("clearSelection"))),
					// 列表（空态区分：无会话 vs 筛选无结果；后者给出清空入口）
					!hasVisible
						? React.createElement("div", { className: "dsm-sm_empty" },
							sessions.length === 0
								? L("noSessions")
								: React.createElement("div", null,
									React.createElement("div", null, L("noMatch")),
									React.createElement(Button, {
										size: "sm", variant: "ghost",
										onClick: function () { setFilter("all"); setVis("all"); setQuery(""); },
									}, L("clearFilters"))))
						: React.createElement("div", { className: clsx("dsm-sm_list", "dsm-sm_listTight") },
							React.createElement("div", { className: clsx("dsm-sm_row", "dsm-sm_rowHead") },
								React.createElement("input", {
									type: "checkbox", className: "dsm-sm_check",
									checked: allShownChecked,
									"aria-checked": someShownChecked && !allShownChecked ? "mixed" : (allShownChecked ? "true" : "false"),
									ref: function (el) { if (el) el.indeterminate = someShownChecked && !allShownChecked; },
									disabled: anyMutationBusy || selectableShown.length === 0,
									"aria-label": L("selectAllShown"),
									onChange: toggleAllShown,
								}),
								React.createElement("span", { className: "dsm-sm_prefGrow" }, L("selectAllShown")),
								React.createElement("span", { className: "dsm-sm_rowNum" }, fmtInt(shown.length))),
							shown.map(function (s) {
								var isBusy = archBusy === s.id;
								var noData = !s.onDisk;
								var unindexed = isUnindexedStatus(s.status);
								var shownTitle = displayTitle(s);
								return React.createElement("div", { key: s.id, className: "dsm-sm_row" },
									React.createElement("input", {
										type: "checkbox", className: "dsm-sm_check",
										"aria-label": shownTitle,
										checked: !!sel[s.id],
										disabled: anyMutationBusy || unindexed,
										onChange: function () { toggleSel(s.id); },
									}),
									React.createElement("span", { className: clsx("dsm-sm_badge", STATUS_BADGE[s.status] || "dsm-sm_bMuted") }, L("status_" + s.status)),
									s.status === "archived" && s.residual && React.createElement("span", { className: clsx("dsm-sm_badge", "dsm-sm_bMuted") }, L("residualArchived")),
									React.createElement("div", { className: "dsm-sm_rowMain" },
										React.createElement("div", { className: "dsm-sm_rowTitle" }, shownTitle),
										React.createElement("div", { className: "dsm-sm_rowSub" }, s.id)),
									React.createElement("div", { className: "dsm-sm_rowValues" },
										React.createElement("span", { className: "dsm-sm_rowNum" }, s.onDisk ? fmtBytes(s.diskSize) : "-"),
										React.createElement("span", { className: "dsm-sm_rowNumSub" }, fmtDate(s.mtime))),
									React.createElement("div", { className: "dsm-sm_rowActions" },
										React.createElement(Button, {
											size: "sm", variant: "ghost",
											title: L("copyId"),
											"aria-label": L("copyId") + " " + shownTitle,
											onClick: function () { copyId(s.id); },
										}, L("copyId")),
										React.createElement(Button, {
											size: "sm", variant: "ghost",
											disabled: noData || unindexed || anyMutationBusy,
											title: noData ? L("noArchiveData") : unindexed ? L("unindexedNotArchivable") : undefined,
											"aria-label": (s.hidden ? L("unarchive") : L("archive")) + " " + shownTitle,
											onClick: function () { setArchived(s); },
										}, isBusy ? L("archiving") : (s.hidden ? L("unarchive") : L("archive")))));
							})),
					// 底部提示
					React.createElement("div", { className: "dsm-sm_foot" }, L("activeHint")),
					React.createElement("div", { className: "dsm-sm_foot" }, L("deleteHint")));

				tabBody = React.createElement("div", { className: "dsm-sm_section" },
					message && React.createElement("div", { className: "dsm-sm_bannerRow" },
						React.createElement("div", { className: "dsm-sm_okBanner", role: "status" }, message.text)),
					error && React.createElement("div", { className: "dsm-sm_bannerRow" },
						React.createElement("div", { className: "dsm-sm_errorBanner", role: "alert" }, L("error") + ": " + error),
						React.createElement("button", { type: "button", className: "dsm-sm_bannerClose", title: L("dismiss"), "aria-label": L("dismiss"), onClick: function () { setError(null); } }, "×")),
					statsBar,
					archivedNote,
					subagentNote,
					listSection,
					purgeCard);
			}

			return React.createElement("div", { className: "dsm-sm-page" }, toolbar, progressBar, tabBody);
		}
		/** The sidebar row's glyph (inline SVG, a stacked-layers broom). */
		function PanelIcon(_props) {
			void _props;
			return React.createElement("svg", {
				width: 18, height: 18, viewBox: "0 0 24 24", fill: "none",
				stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true",
			},
				React.createElement("path", { d: "M3 7h18" }),
				React.createElement("path", { d: "M3 12h12" }),
				React.createElement("path", { d: "M3 17h7" }),
				React.createElement("path", { d: "m16 15 5 5" }),
				React.createElement("path", { d: "m21 15-5 5" }));
		}

		var inject = ["slots", "locale"];

		function apply(ctx) {
			// dictionaries (best effort: hosts without a locale service skip)
			if (ctx.locale && typeof ctx.locale.register === "function") {
				ctx.effect(function () {
					var offZh = ctx.locale.register(LOCALE_NS, "zh", zh);
					var offEn = ctx.locale.register(LOCALE_NS, "en", en);
					return function () { offZh(); offEn(); };
				}, "dsh-session-consistency: dictionaries");
			}

			var t = ctx.locale && typeof ctx.locale.bind === "function"
				? ctx.locale.bind(LOCALE_NS)
				: null;

			// Plugins page detail (keyed slot)
			ctx.slots.inject("plugins.bundle.config", function () {
				return ctx.slots.register({
					name: "plugins.bundle.config",
					key: BUNDLE_NAME,
					locale: LOCALE_NS,
				}, function Section(props) {
					var hostT = props && typeof props.t === "function" ? props.t : t;
					return React.createElement(SessionConsistencyPanel, Object.assign({}, props, hostT ? { t: hostT } : {}));
				});
			});

			// standalone main panel —— 外层容器接管滚动（官方 page 同款：height:100% + overflow:auto）
			ctx.slots.inject("main", function () {
				return ctx.slots.register({
					name: "main",
					key: PANEL_ID,
					locale: LOCALE_NS,
				}, function PanelPage(props) {
					var hostT = props && typeof props.t === "function" ? props.t : t;
					return React.createElement("div", { className: "dsm-sm-scrollPage" },
						React.createElement("div", { className: "dsm-sm-scrollInner" },
							React.createElement(SessionConsistencyPanel, hostT ? { t: hostT } : {})));
				});
			});

			// sidebar row
			ctx.slots.inject("sidebar.panellist", function () {
				return ctx.slots.register({
					name: "sidebar.panellist",
					id: PANEL_ID,
					order: PANEL_ORDER,
					label: function () { return t ? t("nav") : localeBackLabel() === "返回" ? "会话管理" : "Sessions"; },
					locale: LOCALE_NS,
				}, PanelIcon);
			});
		}

		exports.BUNDLE_NAME = BUNDLE_NAME;
		exports.PANEL_ID = PANEL_ID;
		exports.SessionConsistencyPanel = SessionConsistencyPanel;
		exports.DoctorTab = DoctorTab;
		exports.buildDoctorPrompt = buildDoctorPrompt;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
