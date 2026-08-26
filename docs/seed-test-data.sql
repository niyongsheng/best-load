-- 预设测试数据（箱型 + 货物），可重复执行（INSERT OR REPLACE）。
-- 用法：
--   sqlite3 "$HOME/Library/Application Support/com.bestload.desktop/best-load.db" < docs/seed-test-data.sql
-- 然后在页面右上角刷新即可；若服务未运行，先启动应用（pnpm tauri dev）或
-- 独立服务：BEST_LOAD_DB=$(echo "$HOME/Library/Application Support/com.bestload.desktop/best-load.db") cargo run -p best-load-server

-- ============ 箱型 ============
INSERT OR REPLACE INTO bin (id, name, code, desc, width, height, depth, max_weight, color, count, remark) VALUES
  ('bin-40hq-01', '40HQ高柜', '40HQ', '标准 40 尺高柜（内径）', 12032, 2698, 2352, 26000, '#3b82f6', 2, '集装箱，wxhxd 对应 长x高x宽'),
  ('bin-20gp-01', '20GP标准柜', '20GP', '标准 20 尺柜（内径）', 5898, 2393, 2352, 21000, '#748ffc', 3, '集装箱'),
  ('bin-rack-01', '台架箱', 'TJ-01', '小型周转台架箱', 1200, 800, 1000, 1500, '#38d9a9', 4, '叉车搬运');

-- ============ 货物 ============
-- allowed_float_ratio（允许悬空比例）：纸箱 0.25（同默认），重型设备/托盘/长件 0（必须完全支撑）。
-- shape（形状）：'Cube' 立方体（width/depth/height 三边）/ 'Cylinder' 圆柱体（width=depth=直径、height=轴高，不可倒放）。
INSERT OR REPLACE INTO item (id, name, code, desc, width, height, depth, weight, updown, level, loadbear, shape, allowed_float_ratio, color, count, remark) VALUES
  ('item-box-a', '标准纸箱A', 'SKU-A', '600×400×500 纸箱', 600, 400, 500, 12.5, 1, 0, 10, 'Cube', 0.25, '#ffa94d', 150, '大批量小件'),
  ('item-carton-b', '小纸箱B', 'SKU-B', '280×220×180 小件', 280, 220, 180, 3.2, 1, 0, 5, 'Cube', 0.25, '#ffd43b', 300, '可塞缝'),
  ('item-machine-c', '重型设备C', 'SKU-C', '整机设备，禁止倒放', 2000, 1500, 1800, 800, 0, 1, 100, 'Cube', 0, '#69db7c', 3, '大件，无需堆叠'),
  ('item-pallet-d', '托盘货D', 'SKU-D', '木托盘统一码放', 1100, 1100, 1300, 220, 0, 0, 30, 'Cube', 0, '#4dabf7', 20, '托盘单元'),
  ('item-long-e', '超长木箱E', 'SKU-E', '任何箱子都放不下（验证未装箱清单）', 13000, 3000, 3000, 2000, 0, 2, 0, 'Cube', 0, '#da77f2', 1, '超尺寸测试'),
  ('item-drum-f', '钢桶F', 'SKU-F', 'Φ580×890 圆柱钢桶', 580, 890, 580, 118, 0, 1, 60, 'Cylinder', 0.25, '#f783ac', 24, '圆柱货物（算法按外接方盒处理）');
-- 圆柱体货物（shape='Cylinder'，width=depth=直径、height=轴高，算法强制不可倒放仅立放/卧放）：
-- 钢管I 长 4500 远超箱高 2698，只能卧放（RT_HWD）——用于验证卧放渲染姿态。
INSERT OR REPLACE INTO item (id, name, code, desc, width, height, depth, weight, updown, level, loadbear, shape, allowed_float_ratio, color, count, remark) VALUES
  ('item-drum-g', '化工桶G', 'SKU-G', 'Φ600×900 化工桶（200L）', 600, 900, 600, 25, 0, 1, 50, 'Cylinder', 0.25, '#74c0fc', 36, '圆柱货物（算法按外接方盒处理）'),
  ('item-gas-h', '气瓶H', 'SKU-H', 'Φ230×1300 乙炔气瓶', 230, 1300, 230, 65, 0, 0, 0, 'Cylinder', 0, '#b197fc', 12, '立放或卧放，禁止堆叠'),
  ('item-pipe-i', '钢管I', 'SKU-I', 'Φ320×4500 细长钢管', 320, 4500, 320, 180, 0, 0, 0, 'Cylinder', 0, '#ff8787', 8, '超长件，只能卧放'),
  ('item-film-j', '卷膜J', 'SKU-J', 'Φ1000×750 缠绕膜卷', 1000, 750, 1000, 85, 0, 1, 40, 'Cylinder', 0.25, '#63e6be', 18, '宽幅卷材，可堆叠'),
  ('item-can-k', '罐装K', 'SKU-K', 'Φ180×240 包装罐', 180, 240, 180, 5.5, 0, 0, 5, 'Cylinder', 0.5, '#a9e34b', 600, '大批量小件，可塞缝');
