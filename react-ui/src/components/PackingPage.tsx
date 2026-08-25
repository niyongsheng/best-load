import { useMemo, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Collapse,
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
import { CaretRightOutlined, StopOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import type { Bin, Item, PlacedItem } from "../types/bindings";
import { selectTotalCount, useAppStore } from "../stores/useAppStore";
import { PackView } from "../three-view/PackView";

/** 软提示阈值：选中货物展开件数超过该值时提示可能较慢。 */
const SOFT_CAP = 500;

const binColumns: ColumnsType<Bin> = [
  { title: "名称", dataIndex: "name" },
  {
    title: "尺寸 W×H×D",
    width: 150,
    render: (_, r) => `${r.width}×${r.height}×${r.depth}`,
  },
  { title: "数量", dataIndex: "count", width: 55 },
];

const itemColumns: ColumnsType<Item> = [
  { title: "名称", dataIndex: "name" },
  {
    title: "尺寸 W×H×D",
    width: 150,
    render: (_, r) => `${r.width}×${r.height}×${r.depth}`,
  },
  { title: "件数", dataIndex: "count", width: 55 },
];

/** smartpacker RotationType 0..5 对应姿态码（py3dbp 语义，WHD 原始姿态） */
const ROTATION_LABELS = ["WHD", "HWD", "HDW", "DHW", "DWH", "WDH"] as const;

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
}

const binTypeColumns: ColumnsType<BinTypeStat> = [
  { title: "箱型", dataIndex: "binName", ellipsis: true },
  { title: "已用箱数", dataIndex: "usedCount", width: 70 },
  { title: "总件数", dataIndex: "itemCount", width: 70 },
  {
    title: "已装体积 (m³)",
    width: 100,
    render: (_, r) => (r.placedVolume / 1e9).toFixed(3),
  },
  {
    title: "容积 (%)",
    width: 70,
    render: (_, r) => (r.binVolume > 0 ? ((r.placedVolume / r.binVolume) * 100).toFixed(1) : "—"),
  },
  { title: "载重 (kg)", width: 90, render: (_, r) => r.totalWeight.toFixed(2) },
  { title: "核定 (kg)", width: 90, render: (_, r) => r.maxWeight.toFixed(2) },
];

const placedColumns: ColumnsType<PlacedItem> = [
  { title: "序号", dataIndex: "step", width: 46 },
  { title: "名称", dataIndex: "name", width: 80, ellipsis: true },
  {
    title: "尺寸 W×H×D",
    width: 110,
    render: (_, r) => `${r.width}×${r.height}×${r.depth}`,
  },
  {
    title: "姿态",
    width: 48,
    render: (_, r) => ROTATION_LABELS[r.rotation_type] ?? String(r.rotation_type),
  },
  {
    title: "位置 (x,y,z)",
    width: 118,
    render: (_, r) => `(${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.z)})`,
  },
];

/** 装箱规划：勾选箱型/货物 → 选策略 → 计算 → 3D 预览 + 未装箱清单。 */
export function PackingPage() {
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

  const [activeBin, setActiveBin] = useState(0);
  // 每箱独立装箱进度（键 = 箱在 results 中的下标，缺省 = 显示全部）
  const [binSteps, setBinSteps] = useState<Record<number, number>>({});
  // 每箱独立选中件（键 = 箱在 results 中的下标，与滑块一致重置）
  const [selectedSteps, setSelectedSteps] = useState<Record<number, number>>({});

  const canRun = selectedBinIds.length > 0 && selectedItemIds.length > 0 && !packing;

  const onRun = async () => {
    try {
      await runPack();
      // 新结果：进度重置为满量（失败/中断时 store 保留旧 output，不重置）
      setBinSteps({});
      setSelectedSteps({});
      setActiveBin(0);
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  /** 全局未装箱清单：`id#i` 按业务 id 聚合计数 → "名称 ×n"。 */
  const unpackedGroups = useMemo(() => {
    const countById = new Map<string, number>();
    for (const raw of output?.unplaced_item_ids ?? []) {
      const id = raw.replace(/#\d+$/, "");
      countById.set(id, (countById.get(id) ?? 0) + 1);
    }
    return [...countById.entries()].map(([id, n]) => {
      const it = items.find((x) => x.id === id);
      return { id, n, label: it ? it.name : id, color: it?.color || undefined };
    });
  }, [output, items]);

  const current = output?.results[Math.min(activeBin, (output?.results.length ?? 1) - 1)];

  const totalPlaced = current?.placed_items.length ?? 0;
  // 当前箱可见件数：滑块值 clamp 到 [0, 总件数]
  const visibleCount = Math.min(binSteps[activeBin] ?? totalPlaced, totalPlaced);
  // 按真实放置顺序（step）排序后取前 N 件；满量时直接复用原数组保持身份稳定
  const previewItems = useMemo(() => {
    if (!current) return [];
    if (visibleCount >= current.placed_items.length) return current.placed_items;
    return [...current.placed_items].sort((a, b) => a.step - b.step).slice(0, visibleCount);
  }, [current, visibleCount]);

  const selectedStep = selectedSteps[activeBin];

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
      s.placedVolume += r.placed_items.reduce((a, p) => a + p.width * p.height * p.depth, 0);
      s.binVolume += r.width * r.height * r.depth;
      s.totalWeight += r.total_weight;
      s.maxWeight += r.max_weight;
      m.set(r.bin_id, s);
    }
    return [...m.values()];
  }, [output]);

  /** 清单显示最终全部放置件（不受滑块影响），按真实放置顺序排序 */
  const sortedPlaced = useMemo(
    () => (current ? [...current.placed_items].sort((a, b) => a.step - b.step) : []),
    [current],
  );

  /** 清单/3D 双向选中：3D 只选中不动滑块；点清单行时若目标不在可见范围则推进滑块 */
  const selectStep = (step: number) => {
    setSelectedSteps((prev) => ({ ...prev, [activeBin]: step }));
    if (step > visibleCount) {
      setBinSteps((prev) => ({ ...prev, [activeBin]: Math.max(prev[activeBin] ?? totalPlaced, step) }));
    }
  };

  return (
    <div style={{ display: "flex", gap: 16, alignItems: "stretch", height: "calc(100vh - 150px)", minHeight: 560 }}>
      {/* 左：选择与策略 */}
      <div style={{ width: 460, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12 }}>
        <Card title="选择箱型" size="small">
          <Table
            size="small"
            rowKey="id"
            dataSource={bins}
            columns={binColumns}
            pagination={false}
            scroll={{ y: 180 }}
            rowSelection={{
              selectedRowKeys: selectedBinIds,
              onChange: (keys) => setSelectedBinIds(keys as string[]),
            }}
          />
        </Card>
        <Card title="选择货物" size="small">
          <Table
            size="small"
            rowKey="id"
            dataSource={items}
            columns={itemColumns}
            pagination={false}
            scroll={{ y: 180 }}
            rowSelection={{
              selectedRowKeys: selectedItemIds,
              onChange: (keys) => setSelectedItemIds(keys as string[]),
            }}
          />
        </Card>
        <Card title="装箱策略" size="small">
          <Space wrap>
            <Select
              style={{ width: 130 }}
              value={strategy.bigger_first}
              onChange={(v) => setStrategy({ ...strategy, bigger_first: v })}
              options={[
                { value: true, label: "大件优先" },
                { value: false, label: "小件优先" },
              ]}
            />
            <Select
              style={{ width: 110 }}
              value={strategy.put_type}
              onChange={(v) => setStrategy({ ...strategy, put_type: v })}
              options={[
                { value: 1, label: "一般装载" },
                { value: 2, label: "顶开装载" },
              ]}
            />
            {packing ? (
              <Button danger icon={<StopOutlined />} onClick={abortPack}>
                中断
              </Button>
            ) : (
              <Button
                type="primary"
                icon={<CaretRightOutlined />}
                disabled={!canRun}
                onClick={() => void onRun()}
              >
                执行装箱
              </Button>
            )}
          </Space>
          {totalCount > SOFT_CAP && (
            <Alert
              style={{ marginTop: 8 }}
              type="warning"
              showIcon
              message={`共 ${totalCount} 件货物，计算可能较慢，可随时中断`}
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
                packing ? "计算中…" : "勾选箱型与货物后执行装箱"
              }
            />
          </Card>
        ) : (
          <>
          <Card
            size="small"
            style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}
            styles={{ body: { flex: 1, display: "flex", flexDirection: "column", minHeight: 0 } }}
            title={
              output.results.length > 1 ? (
                <Tabs
                  size="small"
                  activeKey={String(activeBin)}
                  onChange={(k) => setActiveBin(Number(k))}
                  items={output.results.map((r, i) => ({
                    key: String(i),
                    label: `${r.bin_name} ${i + 1}号箱`,
                  }))}
                />
              ) : (
                <span>{output.results[0]?.bin_name ?? "装箱结果"}</span>
              )
            }
          >
            {current && (
              <>
                <Space size="large" style={{ marginBottom: 8 }}>
                  <Statistic
                    title="体积利用率"
                    value={current.utilization * 100}
                    precision={1}
                    suffix="%"
                  />
                  <Statistic
                    title="载重"
                    value={current.total_weight}
                    precision={2}
                    suffix={`/ ${current.max_weight} kg`}
                  />
                  <Statistic
                    title="重量利用率"
                    value={current.max_weight > 0 ? (current.total_weight / current.max_weight) * 100 : "—"}
                    precision={current.max_weight > 0 ? 1 : undefined}
                    suffix={current.max_weight > 0 ? "%" : undefined}
                    valueStyle={
                      current.max_weight > 0 && current.total_weight > current.max_weight
                        ? { color: "#cf1322" }
                        : undefined
                    }
                  />
                  <Statistic title="已装件数" value={current.placed_items.length} />
                  <Tooltip title="所有箱型合计未能装入的货物件数（按 count 展开件数计），明细见下方「未装箱」标签">
                    <Statistic
                      title="全局未装件数"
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
                    defaultActiveKey={output.results.length > 1 ? ["stats"] : undefined}
                    items={[
                      {
                        key: "stats",
                        label: `分箱型统计（${binTypeStats.length} 种箱型）`,
                        children: (
                          <Table
                            size="small"
                            rowKey="binId"
                            dataSource={binTypeStats}
                            columns={binTypeColumns}
                            pagination={false}
                            scroll={{ x: 640 }}
                          />
                        ),
                      },
                    ]}
                  />
                )}
                {totalPlaced > 0 && (
                  <div style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 12 }}>
                    <Typography.Text>装箱进度</Typography.Text>
                    <Slider
                      style={{ flex: 1 }}
                      min={0}
                      max={totalPlaced}
                      value={visibleCount}
                      onChange={(v) => setBinSteps((prev) => ({ ...prev, [activeBin]: v }))}
                      tooltip={{ formatter: (v) => `${v} 件` }}
                    />
                    <Typography.Text style={{ whiteSpace: "nowrap" }}>
                      {visibleCount}/{totalPlaced} 件
                    </Typography.Text>
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 320 }}>
                  {/* 全量 result 供高亮查找；previewItems 为滑块切片（满量时身份稳定） */}
                  <PackView
                    result={current}
                    previewItems={previewItems}
                    selectedStep={selectedStep}
                    onSelectStep={(step) =>
                      setSelectedSteps((prev) => ({ ...prev, [activeBin]: step }))
                    }
                  />
                </div>
                {unpackedGroups.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <Typography.Text strong>未装箱：</Typography.Text>
                    <Space size={[4, 4]} wrap>
                      {unpackedGroups.map((g) => (
                        <Tag key={g.id} color={g.color ?? "red"}>
                          {g.label} ×{g.n}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                )}
              </>
            )}
          </Card>
        {current && (
          <Card
            size="small"
            title={`已装清单（${totalPlaced} 件）`}
            style={{ width: 340, flexShrink: 0, display: "flex", flexDirection: "column" }}
            styles={{ body: { flex: 1, minHeight: 0, padding: 8 } }}
          >
            <Table<PlacedItem>
              size="small"
              rowKey="step"
              dataSource={sortedPlaced}
              columns={placedColumns}
              pagination={false}
              scroll={{ x: 400, y: "calc(100vh - 280px)" }}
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
          </Card>
        )}
          </>
        )}
      </div>
    </div>
  );
}
