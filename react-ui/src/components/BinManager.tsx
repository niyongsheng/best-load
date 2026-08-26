import { useMemo, useState } from "react";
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
import { useT } from "../i18n/useT";
import { describeApiError } from "../i18n";
import { formatBinSize } from "../utils/geometry";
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
  const t = useT();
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
      message.success(editing ? t("msg.binUpdated") : t("msg.binCreated"));
    } catch (e) {
      message.error(describeApiError(e, t));
    } finally {
      setSaving(false);
    }
  };

  /** 预置库加入：id 为空 → store 走 createBin 路径，随后 refresh */
  const addPreset = async (p: ContainerPreset) => {
    setAddingCode(p.code);
    try {
      await saveBin({ id: "", ...p });
      message.success(t("msg.binPresetAdded", { name: p.name }));
    } catch (e) {
      message.error(describeApiError(e, t));
    } finally {
      setAddingCode(null);
    }
  };

  const columns = useMemo<ColumnsType<Bin>>(
    () => [
      { title: t("common.name"), dataIndex: "name" },
      { title: t("common.code"), dataIndex: "code", width: 100 },
      {
        title: t("bin.sizeWhd"),
        width: 160,
        render: (_, r) => formatBinSize(r),
      },
      { title: t("bin.maxWeightCol"), dataIndex: "max_weight", width: 90 },
      { title: t("common.qty"), dataIndex: "count", width: 60 },
      {
        title: t("common.color"),
        dataIndex: "color",
        width: 60,
        render: (c: string) => (c ? <Tag color={c} style={{ width: 28 }} /> : "—"),
      },
      { title: t("common.remark"), dataIndex: "remark", ellipsis: true },
      {
        title: t("common.actions"),
        width: 90,
        render: (_, r) => (
          <Space size={0}>
            <Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(r)} />
            <Popconfirm title={t("bin.deleteConfirm")} onConfirm={() => void deleteBin(r.id)}>
              <Button danger size="small" type="text" icon={<DeleteOutlined />} />
            </Popconfirm>
          </Space>
        ),
      },
    ],
    // render 闭包只引用稳定对象（form/setState/store action），无陈旧闭包风险
    [t],
  );

  // 预置库弹窗列：render 引用 addPreset/addingCode,后者变化需重建以刷新 loading
  const presetColumns = useMemo<ColumnsType<ContainerPreset>>(
    () => [
      { title: t("common.name"), dataIndex: "name", ellipsis: true },
      { title: t("common.code"), dataIndex: "code", width: 70 },
      {
        title: t("bin.presetInner"),
        width: 150,
        render: (_, r) => formatBinSize(r),
      },
      {
        title: t("bin.presetOuter"),
        width: 150,
        render: (_, r) => (r.outer ? `${r.outer[0]}×${r.outer[2]}×${r.outer[1]}` : "—"),
      },
      {
        title: t("bin.presetVolume"),
        width: 80,
        render: (_, r) => r.volume ?? "—",
      },
      { title: t("bin.maxWeightCol"), dataIndex: "max_weight", width: 90 },
      { title: t("common.desc"), dataIndex: "desc", ellipsis: true },
      {
        title: t("common.actions"),
        width: 80,
        render: (_, r) => (
          <Button
            size="small"
            type="link"
            loading={addingCode === r.code}
            onClick={() => void addPreset(r)}
          >
            {t("bin.presetAdd")}
          </Button>
        ),
      },
    ],
    [t, addingCode],
  );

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
              {t("bin.add")}
            </Button>
            <Button icon={<DatabaseOutlined />} onClick={() => setPresetOpen(true)}>
              {t("bin.presets")}
            </Button>
          </Space>
        )}
      />
      <Modal
        title={editing ? t("bin.editTitle") : t("bin.createTitle")}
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
              label={t("common.name")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "50%" }}
            >
              <Input placeholder={t("bin.namePlaceholder")} />
            </Form.Item>
            <Form.Item name="code" label={t("common.code")} style={{ width: "50%" }}>
              <Input placeholder={t("bin.codePlaceholder")} />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            <Form.Item
              name="width"
              label={t("common.width")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="height"
              label={t("common.height")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="depth"
              label={t("common.depth")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            <Form.Item
              name="max_weight"
              label={t("bin.maxWeight")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="count"
              label={t("common.qty")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={1} precision={0} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="color"
              label={t("common.color")}
              style={{ width: "33.4%" }}
              normalize={(v) => (typeof v === "string" ? v : (v?.toHexString?.() ?? ""))}
            >
              <ColorPicker showText />
            </Form.Item>
          </Space.Compact>
          <Form.Item name="desc" label={t("common.desc")}>
            <Input />
          </Form.Item>
          <Form.Item name="remark" label={t("common.remark")}>
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={t("bin.presetTitle")}
        open={presetOpen}
        onCancel={() => setPresetOpen(false)}
        footer={null}
        width={1000}
        destroyOnHidden
      >
        <Table
          size="small"
          rowKey="code"
          dataSource={CONTAINER_PRESETS}
          pagination={false}
          columns={presetColumns}
        />
      </Modal>
    </>
  );
}
