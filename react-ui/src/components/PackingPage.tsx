import { useMemo, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Collapse,
  Drawer,
  Empty,
  Select,
  Slider,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { CaretRightOutlined, DownloadOutlined, StopOutlined, UnorderedListOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import type { Bin, Item, PlacedItem } from "../types/bindings";
import { selectTotalCount, useAppStore } from "../stores/useAppStore";
import {
  selectTrialBlocked,
  selectTrialRemainingCount,
  selectTrialRemainingDays,
  useLicenseStore,
} from "../stores/useLicenseStore";
import { useT } from "../i18n/useT";
import { describeApiError } from "../i18n";
import { formatBinSize, formatItemSize, formatPlacedSize, placedItemVolume } from "../utils/geometry";
import { exportPlanExcel, ROTATION_LABELS } from "../utils/exportExcel";
import { PackView } from "../three-view/PackView";

/** 软提示阈值：选中货物展开件数超过该值时提示可能较慢。 */
const SOFT_CAP = 500;

/** 页面纵向固定开销：根容器顶部偏移 = Header 64 + Content 上 padding 16
 * + Radio 按钮组 32 + 下边距 12 = 124；再加 Content 底部 padding 16 = 140。
 * 根容器高度必须是 `calc(100vh - 140px)`，整页才能恰好收进视口（顶部是 124，
 * 底部余 16）：略小则底部空一截，略大则页面高出视口、窗口右侧挂整页滚动条。 */
const PAGE_FIXED_OVERHEAD = 140;

/** 分箱型聚合行（count > 1 展开后多个结果共享 bin_id，按业务箱型合并） */
interface BinTypeStat {
  binId: string;
  binName: string;
  usedCount: number;
  itemCount: number;
  /** 已装体积（mm³） */
  placedVolume: number;
  /** 箱体体积（mm³） */
  binVolume: number;
  totalWeight: number;
  maxWeight: number;
  /** 该箱型所有展开箱均未装入任何货物（未使用，统计行置灰） */
  empty: boolean;
}

/** 装箱规划：勾选箱型/货物 → 选策略 → 计算 → 3D 预览 + 未装箱清单。 */
export function PackingPage() {
  const t = useT();
  const { message } = App.useApp();
  const bins = useAppStore((s) => s.bins);
  const items = useAppStore((s) => s.items);
  const selectedBinIds = useAppStore((s) => s.selectedBinIds);
  const selectedItemIds = useAppStore((s) => s.selectedItemIds);
  const setSelectedBinIds = useAppStore((s) => s.setSelectedBinIds);
  const setSelectedItemIds = useAppStore((s) => s.setSelectedItemIds);
  const strategy = useAppStore((s) => s.strategy);
  const setStrategy = useAppStore((s) => s.setStrategy);
  const output = useAppStore((s) => s.output);
  const packing = useAppStore((s) => s.packing);
  const runPack = useAppStore((s) => s.runPack);
  const abortPack = useAppStore((s) => s.abortPack);
  const totalCount = useAppStore(selectTotalCount);
  const currentPage = useAppStore((s) => s.currentPage);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  /** 激活/试用：未激活且试用耗尽 → 按钮禁用 + 引导去设置页（server 403 兜底） */
  const licenseStatus = useLicenseStore((s) => s.status);
  const trialBlocked = useLicenseStore(selectTrialBlocked);
  const trialRemainingCount = useLicenseStore(selectTrialRemainingCount);
  const trialRemainingDays = useLicenseStore(selectTrialRemainingDays);
  const refreshLicense = useLicenseStore((s) => s.refresh);

  const [activeBin, setActiveBin] = useState(0);
  // 每箱独立装箱进度（键 = 箱在 results 中的下标，缺省 = 显示全部）
  const [binSteps, setBinSteps] = useState<Record<number, number>>({});
  // 每箱独立选中件（键 = 箱在 results 中的下标，与滑块一致重置）
  const [selectedSteps, setSelectedSteps] = useState<Record<number, number>>({});
  // 已装清单抽屉：默认隐藏（整体收起，3D 预览占满整宽），点浮动按钮展开
  const [placedOpen, setPlacedOpen] = useState(false);

  // 列定义此前在模块顶层，含 t 后改为组件内 useMemo([t])：仅在语言切换时重建
  const binColumns = useMemo<ColumnsType<Bin>>(
    () => [
      { title: t("common.name"), dataIndex: "name" },
      {
        title: t("pack.col.binSize"),
        width: 150,
        render: (_, r) => formatBinSize(r),
      },
      { title: t("common.qty"), dataIndex: "count", width: 55 },
    ],
    [t],
  );

  const itemColumns = useMemo<ColumnsType<Item>>(
    () => [
      { title: t("common.name"), dataIndex: "name" },
      {
        title: t("pack.col.itemSize"),
        width: 150,
        render: (_, r) => formatItemSize(r),
      },
      { title: t("common.pieces"), dataIndex: "count", width: 65 },
    ],
    [t],
  );

  const binTypeColumns = useMemo<ColumnsType<BinTypeStat>>(
    () => [
      { title: t("pack.col.binType"), dataIndex: "binName", ellipsis: true },
      { title: t("pack.col.boxes"), dataIndex: "usedCount", width: 70 },
      { title: t("pack.col.totalItems"), dataIndex: "itemCount", width: 70 },
      {
        title: t("pack.col.placedVolume"),
        width: 100,
        render: (_, r) => (r.placedVolume / 1e9).toFixed(3),
      },
      {
        title: (
          <Tooltip title={t("pack.volumeNote")}>
            <span>{t("pack.col.utilization")}</span>
          </Tooltip>
        ),
        width: 70,
        render: (_, r) =>
          (r.binVolume > 0 ? ((r.placedVolume / r.binVolume) * 100).toFixed(1) : "—"),
      },
      { title: t("pack.col.weight"), width: 90, render: (_, r) => r.totalWeight.toFixed(2) },
      { title: t("pack.col.maxWeight"), width: 90, render: (_, r) => r.maxWeight.toFixed(2) },
    ],
    [t],
  );

  const placedColumns = useMemo<ColumnsType<PlacedItem>>(
    () => [
      {
        title: t("pack.col.step"),
        dataIndex: "step",
        width: 46,
        // 行序 = 算法装载顺序（put_order），序号列显示装载序列号；行键/选中仍用真实放置 step
        render: (_, _r, index) => index + 1,
      },
      { title: t("common.name"), dataIndex: "name", width: 80, ellipsis: true },
      {
        title: t("pack.col.itemSize"),
        width: 140,
        render: (_, r) => formatPlacedSize(r),
      },
      {
        title: t("pack.col.rotation"),
        width: 50,
        render: (_, r) => ROTATION_LABELS[r.rotation_type] ?? String(r.rotation_type),
      },
      {
        title: t("pack.col.pos"),
        width: 118,
        render: (_, r) => `(${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.z)})`,
      },
    ],
    [t],
  );

  const canRun =
    selectedBinIds.length > 0 && selectedItemIds.length > 0 && !packing && !trialBlocked;

  const onRun = async () => {
    try {
      await runPack();
      // 新结果：进度重置为满量（失败/中断时 store 保留旧 output，不重置）
      setBinSteps({});
      setSelectedSteps({});
      setActiveBin(0);
      // 成功装箱可能消耗一次试用：在状态变更点刷新（失败静默，不阻塞展示）
      refreshLicense().catch(() => undefined);
    } catch (e) {
      message.error(describeApiError(e, t));
    }
  };

  /** 全局未装箱清单：后端已剥离展开序号（业务 id 可重复，表示多件未装）→ 聚合计数。 */
  const unpackedGroups = useMemo(() => {
    const countById = new Map<string, number>();
    for (const id of output?.unplaced_item_ids ?? []) {
      countById.set(id, (countById.get(id) ?? 0) + 1);
    }
    return [...countById.entries()].map(([id, n]) => {
      const it = items.find((x) => x.id === id);
      return { id, n, label: it ? it.name : id, color: it?.color || undefined };
    });
  }, [output, items]);

  /** 可见结果：过滤掉未装入任何货物的空箱（Tabs/3D/清单不再展示空箱）；
   *  保留原 results 下标，activeBin 与滑块/选件键仍按原下标存取，避免过滤后串箱 */
  const visibleResults = useMemo(() => {
    if (!output) return [];
    return output.results
      .map((r, index) => ({ r, index }))
      .filter(({ r }) => r.placed_items.length > 0);
  }, [output]);
  /** 渲染层回退：activeBin 指向被过滤的空箱时落到第一个可见箱（不改 state） */
  const firstVisibleIndex = visibleResults[0]?.index;
  const effectiveBin =
    firstVisibleIndex == null || visibleResults.some((v) => v.index === activeBin)
      ? activeBin
      : firstVisibleIndex;

  const current = output?.results[Math.min(effectiveBin, (output?.results.length ?? 1) - 1)];

  const totalPlaced = current?.placed_items.length ?? 0;
  // 当前箱可见件数：滑块值 clamp 到 [0, 总件数]
  const visibleCount = Math.min(binSteps[effectiveBin] ?? totalPlaced, totalPlaced);
  // 数组顺序 = 算法 put_order 装载顺序（一般装载 x,z,y / 顶开装载 z,y,x），
  // 直接取前 N 件；满量时复用原数组、部分时 slice 前缀，身份均稳定（InstancedBoxes 前缀增量优化受益）
  const previewItems = useMemo(() => {
    if (!current) return [];
    if (visibleCount >= current.placed_items.length) return current.placed_items;
    return current.placed_items.slice(0, visibleCount);
  }, [current, visibleCount]);

  const selectedStep = selectedSteps[effectiveBin];

  /** 分箱型统计：count > 1 展开后同 bin_id 的多个结果按业务箱型聚合 */
  const binTypeStats = useMemo(() => {
    const m = new Map<string, BinTypeStat>();
    for (const r of output?.results ?? []) {
      const s =
        m.get(r.bin_id) ??
        ({
          binId: r.bin_id,
          binName: r.bin_name,
          usedCount: 0,
          itemCount: 0,
          placedVolume: 0,
          binVolume: 0,
          totalWeight: 0,
          maxWeight: 0,
        } as BinTypeStat);
      s.usedCount += 1;
      s.itemCount += r.placed_items.length;
      // 圆柱按真实体积 πr²h 统计（与外接方盒口径不同，见 pack.volumeNote）
      s.placedVolume += r.placed_items.reduce((a, p) => a + placedItemVolume(p), 0);
      s.binVolume += r.width * r.height * r.depth;
      s.totalWeight += r.total_weight;
      s.maxWeight += r.max_weight;
      m.set(r.bin_id, s);
    }
    return [...m.values()].map((s) => ({ ...s, empty: s.itemCount === 0 }));
  }, [output]);

  /** 未装入任何货物的箱型数（用于折叠面板标题提示） */
  const unusedBinTypeCount = binTypeStats.filter((s) => s.empty).length;

  /** 已装清单（不受滑块影响）：数组顺序 = 算法 put_order 装载顺序
   *  （一般装载 x,z,y / 顶开装载 z,y,x）；step 为真实放置序号，承担高亮/行键身份 */
  const placedInLoadOrder = current?.placed_items ?? [];

  /** 清单/3D 双向选中：3D 只选中不动滑块；点清单行时若目标不在可见范围
   *  （装载顺序位置 ≥ 滑块值）则推进滑块 */
  const selectStep = (step: number) => {
    setSelectedSteps((prev) => ({ ...prev, [effectiveBin]: step }));
    const idx = placedInLoadOrder.findIndex((p) => p.step === step);
    if (idx >= visibleCount) {
      setBinSteps((prev) => ({
        ...prev,
        [effectiveBin]: Math.max(prev[effectiveBin] ?? totalPlaced, idx + 1),
      }));
    }
  };

  /** 导出全部结果的装箱规划为 Excel（每箱一个 sheet，标题区携带箱 WHD），文案按当前语言 */
  const onExportExcel = () => {
    if (!output) return;
    const n = exportPlanExcel(output.results, {
      tabTitle: (name, boxNo) => t("pack.tabTitle", { name, n: boxNo }),
      binSize: t("pack.col.binSize"),
      step: t("pack.col.step"),
      name: t("common.name"),
      size: t("pack.col.itemSize"),
      rotation: t("pack.col.rotation"),
      pos: t("pack.col.pos"),
    });
    message.success(t("pack.exportOk", { n }));
  };

  return (
    <div style={{ display: "flex", gap: 16, alignItems: "stretch", height: `calc(100vh - ${PAGE_FIXED_OVERHEAD}px)` }}>
      {/* 左：选择与策略。窗口 minHeight=760 时根容器 602px 高，
          三类卡片（表 scroll.y 120 + 策略行 95 + 间距）合计 ≈560，无需纵向滚动；
          表内行数多时由表格自身滚动（>500 件提示约 +42 后仍 ≤602）。 */}
      <div style={{ width: 460, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
        <Card title={t("pack.selectBins")} size="small">
          <Table
            size="small"
            rowKey="id"
            dataSource={bins}
            columns={binColumns}
            pagination={false}
            scroll={{ y: 120 }}
            rowSelection={{
              selectedRowKeys: selectedBinIds,
              onChange: (keys) => setSelectedBinIds(keys as string[]),
            }}
          />
        </Card>
        <Card title={t("pack.selectItems")} size="small">
          <Table
            size="small"
            rowKey="id"
            dataSource={items}
            columns={itemColumns}
            pagination={false}
            scroll={{ y: 200 }}
            rowSelection={{
              selectedRowKeys: selectedItemIds,
              onChange: (keys) => setSelectedItemIds(keys as string[]),
            }}
          />
        </Card>
        <Card title={t("pack.strategy")} size="small">
          <Space wrap>
            <Select
              style={{ width: 130 }}
              value={strategy.bigger_first}
              onChange={(v) => setStrategy({ ...strategy, bigger_first: v })}
              options={[
                { value: true, label: t("pack.biggerFirst") },
                { value: false, label: t("pack.smallerFirst") },
              ]}
            />
            <Select
              style={{ width: 110 }}
              value={strategy.put_type}
              onChange={(v) => setStrategy({ ...strategy, put_type: v })}
              options={[
                { value: 1, label: t("pack.generalLoad") },
                { value: 2, label: t("pack.topLoad") },
              ]}
            />
            {packing ? (
              <Button danger icon={<StopOutlined />} onClick={abortPack}>
                {t("pack.abort")}
              </Button>
            ) : (
              <Button
                type="primary"
                icon={<CaretRightOutlined />}
                disabled={!canRun}
                onClick={() => void onRun()}
              >
                {t("pack.run")}
              </Button>
            )}
          </Space>
          {totalCount > SOFT_CAP && (
            <Alert
              style={{ marginTop: 8 }}
              type="warning"
              showIcon
              message={t("pack.slowTip", { n: totalCount })}
            />
          )}
          {licenseStatus && !licenseStatus.activated && (
            <Alert
              style={{ marginTop: 8 }}
              type={trialBlocked ? "warning" : "info"}
              showIcon
              message={
                trialBlocked
                  ? t("license.trialExhausted")
                  : t("license.trial", { n: trialRemainingCount, m: trialRemainingDays })
              }
              action={
                trialBlocked ? (
                  <Button size="small" type="primary" onClick={() => setSettingsOpen(true)}>
                    {t("license.goActivate")}
                  </Button>
                ) : undefined
              }
            />
          )}
        </Card>
      </div>

      {/* 右：结果与 3D 预览 */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", gap: 12, alignItems: "stretch" }}>
        {!output ? (
          <Card size="small" style={{ flex: 1, minWidth: 0 }}>
            <Empty
              style={{ marginTop: 80 }}
              description={
                packing ? t("pack.emptyComputing") : t("pack.emptyIdle")
              }
            />
          </Card>
        ) : (
          <>
          <Card
            size="small"
            style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}
            /* 纵向不滚动（窗口 minHeight 760 时内容恰好放得下）；
               数据区 minWidth 714（统计行单行自然宽），窗口不足以放下时
               整片内容横向滚动，避免统计数字折行 */
            styles={{ body: { flex: 1, display: "flex", flexDirection: "column", minHeight: 0, overflowX: "auto", overflowY: "hidden" } }}
            title={
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {visibleResults.length > 1 ? (
                  <Tabs
                    size="small"
                    style={{ flex: 1 }}
                    activeKey={String(effectiveBin)}
                    onChange={(k) => setActiveBin(Number(k))}
                    items={visibleResults.map(({ r, index }) => ({
                      key: String(index),
                      label: t("pack.tabTitle", { name: r.bin_name, n: index + 1 }),
                    }))}
                  />
                ) : (
                  <span style={{ flex: 1 }}>
                    {visibleResults[0]?.r.bin_name ?? output.results[0]?.bin_name ?? t("pack.resultFallback")}
                  </span>
                )}
                {/* 导出全部结果：一个箱型一个 sheet（与当前预览箱无关） */}
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  disabled={visibleResults.length === 0}
                  onClick={onExportExcel}
                >
                  {t("pack.exportExcel")}
                </Button>
              </div>
            }
          >
            {visibleResults.length > 0 && current ? (
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  minWidth: 714,
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <Space size="large" style={{ marginBottom: 8 }}>
                  <Tooltip title={t("pack.volumeNote")}>
                    <Statistic
                      title={t("pack.statUtilization")}
                      value={current.utilization * 100}
                      precision={1}
                      suffix="%"
                    />
                  </Tooltip>
                  <Statistic
                    title={t("pack.statWeight")}
                    value={current.total_weight}
                    precision={2}
                    suffix={`/ ${current.max_weight} kg`}
                  />
                  <Statistic
                    title={t("pack.statWeightUtil")}
                    value={current.max_weight > 0 ? (current.total_weight / current.max_weight) * 100 : "—"}
                    precision={current.max_weight > 0 ? 1 : undefined}
                    suffix={current.max_weight > 0 ? "%" : undefined}
                    valueStyle={
                      current.max_weight > 0 && current.total_weight > current.max_weight
                        ? { color: "#cf1322" }
                        : undefined
                    }
                  />
                  <Statistic title={t("pack.statPlaced")} value={current.placed_items.length} />
                  <Tooltip title={t("pack.unplacedTooltip")}>
                    <Statistic
                      title={t("pack.statUnplaced")}
                      value={output.unplaced_item_ids.length}
                      valueStyle={
                        output.unplaced_item_ids.length > 0 ? { color: "#cf1322" } : undefined
                      }
                    />
                  </Tooltip>
                </Space>
                {binTypeStats.length > 0 && (
                  <Collapse
                    ghost
                    size="small"
                    style={{ marginBottom: 8 }}
                    items={[
                      {
                        key: "stats",
                        label: `${t("pack.statsCollapse", { n: binTypeStats.length })}${
                          unusedBinTypeCount > 0 ? t("pack.statsUnused", { m: unusedBinTypeCount }) : ""
                        }`,
                        children: (
                          <Table
                            size="small"
                            rowKey="binId"
                            dataSource={binTypeStats}
                            columns={binTypeColumns}
                            pagination={false}
                            scroll={{ x: 640 }}
                            onRow={(r) =>
                              r.empty ? { style: { opacity: 0.45 } } : {}
                            }
                          />
                        ),
                      },
                    ]}
                  />
                )}
                {totalPlaced > 0 && (
                  <div style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 12 }}>
                    <Typography.Text>{t("pack.progress")}</Typography.Text>
                    <Slider
                      style={{ flex: 1 }}
                      min={0}
                      max={totalPlaced}
                      value={visibleCount}
                      onChange={(v) => setBinSteps((prev) => ({ ...prev, [effectiveBin]: v }))}
                      tooltip={{ formatter: (v) => t("pack.sliderTooltip", { n: v ?? 0 }) }}
                    />
                    <Typography.Text style={{ whiteSpace: "nowrap" }}>
                      {t("pack.progressCount", { a: visibleCount, b: totalPlaced })}
                    </Typography.Text>
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 150, position: "relative" }}>
                  {/* 已装清单默认隐藏：右上角浮动按钮打开抽屉，不占预览空间 */}
                  <Tooltip title={t("pack.listTitle", { n: totalPlaced })}>
                    <Button
                      size="small"
                      icon={<UnorderedListOutlined />}
                      onClick={() => setPlacedOpen(true)}
                      style={{ position: "absolute", top: 8, right: 8, zIndex: 10 }}
                    />
                  </Tooltip>
                  {/* 全量 result 供高亮查找；previewItems 为滑块切片（满量时身份稳定） */}
                  <PackView
                    result={current}
                    previewItems={previewItems}
                    selectedStep={selectedStep}
                    onSelectStep={(step) =>
                      setSelectedSteps((prev) => ({ ...prev, [effectiveBin]: step }))
                    }
                    /* 页面隐藏时停止 3D 渲染（页面常驻挂载，display:none 不自动停帧） */
                    frameloop={currentPage === "packing" ? "always" : "never"}
                  />
                </div>
                {unpackedGroups.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <Typography.Text strong>{t("pack.unpacked")}</Typography.Text>
                    <Space size={[4, 4]} wrap>
                      {unpackedGroups.map((g) => (
                        <Tag key={g.id} color={g.color ?? "red"}>
                          {g.label} ×{g.n}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                )}
              </div>
            ) : (
              <Empty
                style={{ marginTop: 80 }}
                description={t("pack.emptyResult")}
              />
            )}
          </Card>
        {current && visibleResults.length > 0 && (
          /* 抽屉式已装清单：默认整体隐藏，点预览区浮动按钮展开；关闭即收起 */
          <Drawer
            title={t("pack.listTitle", { n: totalPlaced })}
            placement="right"
            width={400}
            open={placedOpen}
            onClose={() => setPlacedOpen(false)}
          >
            <Table<PlacedItem>
              size="small"
              rowKey="step"
              dataSource={placedInLoadOrder}
              columns={placedColumns}
              pagination={false}
              scroll={{ x: 400 }}
              rowSelection={{
                type: "radio",
                hideSelectAll: true,
                selectedRowKeys: selectedStep != null ? [selectedStep] : [],
                onChange: (keys) => {
                  const k = keys[0];
                  if (k != null) selectStep(Number(k));
                },
              }}
              onRow={(r) => ({
                onClick: () => selectStep(r.step),
                style: { cursor: "pointer" },
              })}
            />
          </Drawer>
        )}
          </>
        )}
      </div>
    </div>
  );
}
