-- AI 运营菜单与权限码。老库已经跑过 bootstrap，菜单是数据不是表结构，
-- 所以用 NOT EXISTS 兜底：重复执行不会产生第二条菜单。
-- 全新库这里整段跳过，由 bootstrapSystem 自己建菜单，避免两边各建一份。
-- 中文菜单名必须先声明连接字符集，否则在某些客户端下按 latin1 解释会存成乱码。
SET NAMES utf8mb4;
INSERT INTO sys_menu (parent_id, name, type, path, component, perms, icon, order_num, visible, status, created_at, updated_at)
SELECT NULL, 'AI 运营', 'DIRECTORY', '/admin/ai', 'admin/ai', NULL, 'sparkles', 3, 1, 'ACTIVE', NOW(3), NOW(3)
FROM (SELECT 1) AS seed
WHERE EXISTS (SELECT 1 FROM (SELECT id FROM sys_menu WHERE path = '/admin/system' AND type = 'DIRECTORY' LIMIT 1) AS initialized)
  AND NOT EXISTS (SELECT 1 FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai' AND type = 'DIRECTORY') AS existing);

INSERT INTO sys_menu (parent_id, name, type, path, component, perms, icon, order_num, visible, status, created_at, updated_at)
SELECT p.id, '设备台账', 'MENU', '/admin/ai/devices', 'admin/ai/devices/page', 'ai:device:list', NULL, 1, 1, 'ACTIVE', NOW(3), NOW(3)
FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai' AND type = 'DIRECTORY' LIMIT 1) AS p
WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai/devices') AS existing);

INSERT INTO sys_menu (parent_id, name, type, path, component, perms, icon, order_num, visible, status, created_at, updated_at)
SELECT p.id, '客服工单', 'MENU', '/admin/ai/tickets', 'admin/ai/tickets/page', 'ai:ticket:list', NULL, 2, 1, 'ACTIVE', NOW(3), NOW(3)
FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai' AND type = 'DIRECTORY' LIMIT 1) AS p
WHERE NOT EXISTS (SELECT 1 FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai/tickets') AS existing);

-- 按钮级权限：非超管角色要靠这些行才能拿到 ai:device:grant 之类的权限码。
INSERT INTO sys_menu (parent_id, name, type, path, component, perms, icon, order_num, visible, status, created_at, updated_at)
SELECT p.id, b.name, 'BUTTON', NULL, NULL, b.perms, NULL, 99, 0, 'ACTIVE', NOW(3), NOW(3)
FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai/devices' LIMIT 1) AS p
JOIN (
    SELECT '调整额度' AS name, 'ai:device:grant' AS perms
    UNION ALL SELECT '设备设置', 'ai:device:update'
    UNION ALL SELECT '导入序列号', 'ai:device:import'
) AS b
WHERE NOT EXISTS (
    SELECT 1 FROM (SELECT perms FROM sys_menu WHERE perms IN ('ai:device:grant', 'ai:device:update', 'ai:device:import')) AS existing
);

INSERT INTO sys_menu (parent_id, name, type, path, component, perms, icon, order_num, visible, status, created_at, updated_at)
SELECT p.id, '回复工单', 'BUTTON', NULL, NULL, 'ai:ticket:reply', NULL, 99, 0, 'ACTIVE', NOW(3), NOW(3)
FROM (SELECT id FROM sys_menu WHERE path = '/admin/ai/tickets' LIMIT 1) AS p
WHERE NOT EXISTS (SELECT 1 FROM (SELECT perms FROM sys_menu WHERE perms = 'ai:ticket:reply') AS existing);

-- 挂到超级管理员角色，否则侧栏不会出现（侧栏读角色菜单，isAdmin 只豁免权限判断）。
INSERT INTO sys_role_menu (roleId, menuId)
SELECT r.id, m.id
FROM sys_role r
JOIN sys_menu m
    ON m.path IN ('/admin/ai', '/admin/ai/devices', '/admin/ai/tickets')
    OR m.perms IN ('ai:device:grant', 'ai:device:update', 'ai:device:import', 'ai:ticket:reply')
WHERE r.code = 'admin'
  AND NOT EXISTS (
      SELECT 1 FROM (SELECT roleId, menuId FROM sys_role_menu) AS rm WHERE rm.roleId = r.id AND rm.menuId = m.id
  );
