import { useState } from "react";
import {
  App,
  Button,
  ColorPicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
} from "antd";
import { DatabaseOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import type { Bin } from "../types/bindings";
import { useAppStore } from "../stores/useAppStore";
import { CONTAINER_PRESETS } from "../constants/containerPresets";
import type { ContainerPreset } from "../constants/containerPresets";

const EMPTY: Omit<Bin, "id"> = {
  name: "",
  code: "",
  desc: "",
  width: 1000,
  height: 1000,
  depth: 1000,
  max_weight: 1000,
  color: "#3b82f6",
  count: 1,
  remark: "",
};

/** 箱型管理：箱型的增删改查（SQLite 持久化）。 */
export function BinManager() {
  const { message } = App.useApp();
  const bins = useAppStore((s) => s.bins);
  const saveBin = useAppStore((s) => s.saveBin);
  const deleteBin = useAppStore((s) => s.deleteBin);
  const [form] = Form.useForm<Bin>();
  const [editing, setEditing] = useState<Bin | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [addingCode, setAddingCode] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({ id: "", ...EMPTY });
    setOpen(true);
  };
  const openEdit = (b: Bin) => {
    setEditing(b);
    form.setFieldsValue(b);
    setOpen(true);
  };

  const onOk = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await saveBin({ ...v, count: Math.trunc(v.count) });
      setOpen(false);
      message.success(editing ? "已更新箱型" : "已新增箱型");
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  /** 预置库加入：id 为空 → store 走 createBin 路径，随后 refresh */
  const addPreset = async (p: ContainerPreset) => {
    setAddingCode(p.code);
    try {
      await saveBin({ id: "", ...p });
      message.success(`已加入「${p.name}」，可编辑调整`);
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setAddingCode(null);
    }
  };

  const columns: ColumnsType<Bin> = [
    { title: "名称", dataIndex: "name" },
    { title: "编码", dataIndex: "code", width: 100 },
    {
      title: "尺寸 W×H×D (mm)",
      width: 160,
      render: (_, r) => `${r.width} × ${r.height} × ${r.depth}`,
    },
    { title: "载重 (kg)", dataIndex: "max_weight", width: 90 },
    { title: "数量", dataIndex: "count", width: 60 },
    {
      title: "颜色",
      dataIndex: "color",
      width: 60,
      render: (c: string) => (c ? <Tag color={c} style={{ width: 28 }} /> : "—"),
    },
    { title: "备注", dataIndex: "remark", ellipsis: true },
    {
      title: "操作",
      width: 90,
      render: (_, r) => (
        <Space size={0}>
          <Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          <Popconfirm title="删除该箱型？" onConfirm={() => void deleteBin(r.id)}>
            <Button danger size="small" type="text" icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <>
      <Table
        size="small"
        rowKey="id"
        dataSource={bins}
        columns={columns}
        pagination={false}
        title={() => (
          <Space>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增箱型
            </Button>
            <Button icon={<DatabaseOutlined />} onClick={() => setPresetOpen(true)}>
              预置库
            </Button>
          </Space>
        )}
      />
      <Modal
        title={editing ? "编辑箱型" : "新增箱型"}
        open={open}
        onOk={() => void onOk()}
        onCancel={() => setOpen(false)}
        confirmLoading={saving}
        width={560}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="id" hidden>
            <Input />
          </Form.Item>
          <Space.Compact block>
            <Form.Item
              name="name"
              label="名称"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "50%" }}
            >
              <Input placeholder="如：40HQ 高柜" />
            </Form.Item>
            <Form.Item name="code" label="编码" style={{ width: "50%" }}>
              <Input placeholder="如：40HQ" />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            <Form.Item
              name="width"
              label="宽 (mm)"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="height"
              label="高 (mm)"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="depth"
              label="深 (mm)"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            <Form.Item
              name="max_weight"
              label="核定载重 (kg)"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="count"
              label="数量"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={1} precision={0} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="color"
              label="颜色"
              style={{ width: "33.4%" }}
              normalize={(v) => (typeof v === "string" ? v : (v?.toHexString?.() ?? ""))}
            >
              <ColorPicker showText />
            </Form.Item>
          </Space.Compact>
          <Form.Item name="desc" label="描述">
            <Input />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title="预置标准货柜库"
        open={presetOpen}
        onCancel={() => setPresetOpen(false)}
        footer={null}
        width={780}
        destroyOnHidden
      >
        <Table
          size="small"
          rowKey="code"
          dataSource={CONTAINER_PRESETS}
          pagination={false}
          columns={[
            { title: "名称", dataIndex: "name" },
            { title: "编码", dataIndex: "code", width: 70 },
            {
              title: "尺寸 W×H×D (mm)",
              width: 150,
              render: (_, r) => `${r.width}×${r.height}×${r.depth}`,
            },
            { title: "载重 (kg)", dataIndex: "max_weight", width: 90 },
            { title: "描述", dataIndex: "desc", ellipsis: true },
            {
              title: "操作",
              width: 80,
              render: (_, r) => (
                <Button
                  size="small"
                  type="link"
                  loading={addingCode === r.code}
                  onClick={() => void addPreset(r)}
                >
                  加入
                </Button>
              ),
            },
          ]}
        />
      </Modal>
    </>
  );
}
