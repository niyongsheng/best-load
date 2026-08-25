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
  Switch,
  Table,
  Tag,
} from "antd";
import { DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import type { Item } from "../types/bindings";
import { useAppStore } from "../stores/useAppStore";

const EMPTY: Omit<Item, "id"> = {
  name: "",
  code: "",
  desc: "",
  width: 100,
  height: 100,
  depth: 100,
  weight: 1,
  updown: true,
  level: 0,
  loadbear: 0,
  allowed_float_ratio: 0.25,
  color: "",
  count: 1,
  remark: "",
};

/** 货物管理：货物的增删改查（SQLite 持久化）。 */
export function ItemManager() {
  const { message } = App.useApp();
  const items = useAppStore((s) => s.items);
  const saveItem = useAppStore((s) => s.saveItem);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const [form] = Form.useForm<Item>();
  const [editing, setEditing] = useState<Item | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({ id: "", ...EMPTY });
    setOpen(true);
  };
  const openEdit = (it: Item) => {
    setEditing(it);
    form.setFieldsValue(it);
    setOpen(true);
  };

  const onOk = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await saveItem({
        ...v,
        count: Math.trunc(v.count),
        level: Math.trunc(v.level),
        loadbear: Math.trunc(v.loadbear),
      });
      setOpen(false);
      message.success(editing ? "已更新货物" : "已新增货物");
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<Item> = [
    { title: "名称", dataIndex: "name" },
    { title: "编码", dataIndex: "code", width: 100 },
    {
      title: "尺寸 W×H×D (mm)",
      width: 150,
      render: (_, r) => `${r.width} × ${r.height} × ${r.depth}`,
    },
    { title: "重量 (kg)", dataIndex: "weight", width: 90 },
    { title: "件数", dataIndex: "count", width: 60 },
    {
      title: "可倒放",
      dataIndex: "updown",
      width: 70,
      render: (v: boolean) => (v ? "是" : "否"),
    },
    { title: "优先级", dataIndex: "level", width: 70 },
    { title: "承重", dataIndex: "loadbear", width: 70 },
    {
      title: "悬空比例",
      dataIndex: "allowed_float_ratio",
      width: 80,
      render: (v: number) => `${(v * 100).toFixed(0)}%`,
    },
    {
      title: "颜色",
      dataIndex: "color",
      width: 60,
      render: (c: string) => (c ? <Tag color={c} style={{ width: 28 }} /> : "—"),
    },
    {
      title: "操作",
      width: 90,
      render: (_, r) => (
        <Space size={0}>
          <Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(r)} />
          <Popconfirm title="删除该货物？" onConfirm={() => void deleteItem(r.id)}>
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
        dataSource={items}
        columns={columns}
        pagination={false}
        title={() => (
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新增货物
          </Button>
        )}
      />
      <Modal
        title={editing ? "编辑货物" : "新增货物"}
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
              <Input placeholder="如：纸箱A" />
            </Form.Item>
            <Form.Item name="code" label="编码" style={{ width: "50%" }}>
              <Input placeholder="如：SKU-001" />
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
              name="weight"
              label="重量 (kg)"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="count"
              label="件数"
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
              <ColorPicker showText allowClear />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            <Form.Item
              name="updown"
              label="允许倒放（6 姿态旋转）"
              valuePropName="checked"
              style={{ width: "33.4%" }}
            >
              <Switch />
            </Form.Item>
            <Form.Item
              name="level"
              label="装箱优先级（小先装）"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber precision={0} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="loadbear"
              label="承重能力"
              rules={[{ required: true, message: "必填" }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber precision={0} style={{ width: "100%" }} />
            </Form.Item>
          </Space.Compact>
          <Form.Item
            name="allowed_float_ratio"
            label="允许悬空比例"
            extra="允许底面悬空的占比：0 = 必须完全支撑，1 = 不限悬空（缺省 0.25）"
            style={{ maxWidth: 360 }}
          >
            <InputNumber min={0} max={1} step={0.01} precision={2} style={{ width: "100%" }} />
          </Form.Item>
          <Form.Item name="desc" label="描述">
            <Input />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
