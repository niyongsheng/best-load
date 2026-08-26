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
  Radio,
  Space,
  Switch,
  Table,
  Tag,
} from "antd";
import { DeleteOutlined, EditOutlined, PlusOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { ItemShape, type Item } from "../types/bindings";
import { useAppStore } from "../stores/useAppStore";
import { useT } from "../i18n/useT";
import { describeApiError } from "../i18n";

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
  shape: ItemShape.Cube,
  allowed_float_ratio: 0.25,
  color: "",
  count: 1,
  remark: "",
};

/** 表单值 = 业务字段 + UI 专属字段 diameter(仅圆柱录入用,不进请求体)。 */
type ItemFormValues = Item & { diameter?: number };

/** 货物管理：货物的增删改查（SQLite 持久化）。 */
export function ItemManager() {
  const t = useT();
  const { message } = App.useApp();
  const items = useAppStore((s) => s.items);
  const saveItem = useAppStore((s) => s.saveItem);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const [form] = Form.useForm<ItemFormValues>();
  const [editing, setEditing] = useState<Item | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const shape = Form.useWatch("shape", form) ?? ItemShape.Cube;

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({ id: "", ...EMPTY, diameter: undefined });
    setOpen(true);
  };
  const openEdit = (it: Item) => {
    setEditing(it);
    // 旧数据 shape 由服务端迁移保证存在;直径取 width(圆柱时 width=depth=直径)
    form.setFieldsValue({ ...it, shape: it.shape ?? ItemShape.Cube, diameter: it.width });
    setOpen(true);
  };

  const onOk = async () => {
    const v = await form.validateFields();
    const { diameter, ...rest } = v;
    const shape = rest.shape ?? ItemShape.Cube;
    setSaving(true);
    try {
      await saveItem({
        ...rest,
        shape,
        // 圆柱体算法强制不可倒放:落库前兜底置 false(表单已隐藏该开关)
        updown: shape === ItemShape.Cylinder ? false : rest.updown,
        // 圆柱体:width=depth=直径、height=轴高
        width: shape === ItemShape.Cylinder ? (diameter ?? rest.width) : rest.width,
        depth: shape === ItemShape.Cylinder ? (diameter ?? rest.depth) : rest.depth,
        count: Math.trunc(v.count),
        level: Math.trunc(v.level),
        loadbear: Math.trunc(v.loadbear),
      });
      setOpen(false);
      message.success(editing ? t("msg.itemUpdated") : t("msg.itemCreated"));
    } catch (e) {
      message.error(describeApiError(e, t));
    } finally {
      setSaving(false);
    }
  };

  const columns = useMemo<ColumnsType<Item>>(
    () => [
      { title: t("common.name"), dataIndex: "name" },
      { title: t("common.code"), dataIndex: "code", width: 100 },
      {
        title: t("item.shape"),
        dataIndex: "shape",
        width: 90,
        render: (s: ItemShape) =>
          s === ItemShape.Cylinder ? (
            <Tag color="blue">{t("item.shapeCylinder")}</Tag>
          ) : (
            <Tag>{t("item.shapeCube")}</Tag>
          ),
      },
      {
        title: t("item.colSize"),
        width: 150,
        render: (_, r) =>
          r.shape === ItemShape.Cylinder
            ? `Φ${r.width} × ${r.height}`
            : `${r.width} × ${r.depth} × ${r.height}`,
      },
      { title: t("item.weight"), dataIndex: "weight", width: 90 },
      { title: t("common.pieces"), dataIndex: "count", width: 65 },
      {
        title: t("item.updown"),
        dataIndex: "updown",
        width: 70,
        render: (v: boolean) => (v ? t("common.yes") : t("common.no")),
      },
      { title: t("item.level"), dataIndex: "level", width: 70 },
      { title: t("item.loadbear"), dataIndex: "loadbear", width: 70 },
      {
        title: t("item.floatRatio"),
        dataIndex: "allowed_float_ratio",
        width: 80,
        render: (v: number) => `${(v * 100).toFixed(0)}%`,
      },
      {
        title: t("common.color"),
        dataIndex: "color",
        width: 60,
        render: (c: string) => (c ? <Tag color={c} style={{ width: 28 }} /> : "—"),
      },
      {
        title: t("common.actions"),
        width: 90,
        render: (_, r) => (
          <Space size={0}>
            <Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(r)} />
            <Popconfirm title={t("item.deleteConfirm")} onConfirm={() => void deleteItem(r.id)}>
              <Button danger size="small" type="text" icon={<DeleteOutlined />} />
            </Popconfirm>
          </Space>
        ),
      },
    ],
    // render 闭包只引用稳定对象（form/setState/store action），无陈旧闭包风险
    [t],
  );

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
            {t("item.add")}
          </Button>
        )}
      />
      <Modal
        title={editing ? t("item.editTitle") : t("item.createTitle")}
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
          <Form.Item
            name="shape"
            label={t("item.shape")}
            style={{ maxWidth: 360 }}
            extra={shape === ItemShape.Cylinder ? t("item.cylinderHint") : undefined}
          >
            <Radio.Group
              onChange={(e) => {
                if (e.target.value === ItemShape.Cylinder) {
                  // 切圆柱:当前宽作为直径预填,宽=深=直径;圆柱不可倒放(算法强制)
                  const w = form.getFieldValue("width") ?? 100;
                  form.setFieldsValue({ diameter: w, width: w, depth: w, updown: false });
                }
              }}
            >
              <Radio.Button value={ItemShape.Cube}>{t("item.shapeCube")}</Radio.Button>
              <Radio.Button value={ItemShape.Cylinder}>{t("item.shapeCylinder")}</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Space.Compact block>
            <Form.Item
              name="name"
              label={t("common.name")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "50%" }}
            >
              <Input placeholder={t("item.namePlaceholder")} />
            </Form.Item>
            <Form.Item name="code" label={t("common.code")} style={{ width: "50%" }}>
              <Input placeholder={t("item.codePlaceholder")} />
            </Form.Item>
          </Space.Compact>
          {shape === ItemShape.Cylinder ? (
            <Space.Compact block>
              <Form.Item
                name="diameter"
                label={t("item.diameter")}
                rules={[{ required: true, message: t("common.required") }]}
                style={{ width: "50%" }}
              >
                <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
              </Form.Item>
              <Form.Item
                name="height"
                label={t("common.height")}
                rules={[{ required: true, message: t("common.required") }]}
                style={{ width: "50%" }}
              >
                <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
              </Form.Item>
            </Space.Compact>
          ) : (
            <Space.Compact block>
              <Form.Item
                name="width"
                label={t("item.length")}
                rules={[{ required: true, message: t("common.required") }]}
                style={{ width: "33.4%" }}
              >
                <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
              </Form.Item>
              <Form.Item
                name="depth"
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
            </Space.Compact>
          )}
          <Space.Compact block>
            <Form.Item
              name="weight"
              label={t("item.weight")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: "33.4%" }}
            >
              <InputNumber min={0} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="count"
              label={t("common.pieces")}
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
              <ColorPicker showText allowClear />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            {shape === ItemShape.Cube && (
              <Form.Item
                name="updown"
                label={t("item.updownLabel")}
                valuePropName="checked"
                style={{ width: "33.4%" }}
              >
                <Switch />
              </Form.Item>
            )}
            <Form.Item
              name="level"
              label={t("item.levelLabel")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: shape === ItemShape.Cylinder ? "50%" : "33.4%" }}
            >
              <InputNumber precision={0} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="loadbear"
              label={t("item.loadbearLabel")}
              rules={[{ required: true, message: t("common.required") }]}
              style={{ width: shape === ItemShape.Cylinder ? "50%" : "33.4%" }}
            >
              <InputNumber precision={0} style={{ width: "100%" }} />
            </Form.Item>
          </Space.Compact>
          <Form.Item
            name="allowed_float_ratio"
            label={t("item.floatRatioLabel")}
            extra={t("item.floatRatioExtra")}
            style={{ maxWidth: 360 }}
          >
            <InputNumber min={0} max={1} step={0.01} precision={2} style={{ width: "100%" }} />
          </Form.Item>
          <Form.Item name="desc" label={t("common.desc")}>
            <Input />
          </Form.Item>
          <Form.Item name="remark" label={t("common.remark")}>
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
