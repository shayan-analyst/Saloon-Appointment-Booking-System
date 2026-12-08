-- Reference data: plans (Table 9.1), permission catalogue and system role templates (Table 6.1). Safe to re-run.
INSERT INTO saas_plans(code,name,monthly_price_pkr,branch_limit,staff_per_branch_limit,features) VALUES
 ('free','Free',0,1,5,'{"custom_roles":"basic","multi_branch_reports":false,"membership":"basic","audit":"own","export":false,"email":"basic","support":"standard"}'),
 ('standard','Standard',4999,2,5,'{"custom_roles":"tenant","multi_branch_reports":true,"membership":"standard","audit":"expanded","export":false,"email":"configured","support":"standard"}'),
 ('premium','Premium',11999,4,10,'{"custom_roles":"advanced","multi_branch_reports":true,"membership":"custom","audit":"advanced","export":true,"email":"configured","support":"priority"}')
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, monthly_price_pkr=EXCLUDED.monthly_price_pkr, branch_limit=EXCLUDED.branch_limit, staff_per_branch_limit=EXCLUDED.staff_per_branch_limit, features=EXCLUDED.features;

INSERT INTO permissions(permission_key,module,description) VALUES
 ('tenant.profile.manage','tenant','Edit the salon profile'),
 ('branch.view','branch','See branches and their hours'),
 ('branch.manage','branch','Create and edit branches, hours and policies'),
 ('service.view','service','See the service catalogue'),
 ('service.manage','service','Create and edit services and categories'),
 ('staff.view','staff','See employees'),
 ('staff.manage','staff','Create, edit, suspend employees'),
 ('staff.role.assign','staff','Assign roles and permissions'),
 ('staff.schedule.manage','staff','Manage shifts, breaks and time off'),
 ('availability.override','staff','Override availability with a reason'),
 ('booking.view','booking','See all bookings of the branch'),
 ('booking.view.own','booking','See own assigned bookings'),
 ('booking.create','booking','Create bookings'),
 ('booking.walkin','booking','Create walk-in bookings'),
 ('booking.reschedule','booking','Reschedule bookings'),
 ('booking.cancel','booking','Cancel bookings'),
 ('booking.status.update','booking','Check in, start, complete, no-show'),
 ('payment.record','payment','Record payments at the counter'),
 ('payment.refund','payment','Record refunds'),
 ('invoice.view','payment','See invoices'),
 ('customer.view','customer','See customers'),
 ('customer.manage','customer','Create and edit customers'),
 ('membership.view','membership','See customer packages and memberships'),
 ('membership.manage','membership','Create and edit customer packages'),
 ('membership.sell','membership','Sell a package to a customer'),
 ('review.view','review','See customer reviews'),
 ('review.moderate','review','Hide or flag reviews'),
 ('attendance.view','attendance','See attendance'),
 ('attendance.record','attendance','Record attendance for others'),
 ('attendance.own','attendance','Punch own attendance'),
 ('task.view.own','task','See own cleaning tasks'),
 ('task.manage','task','Create and assign cleaning tasks'),
 ('report.view','report','See reports'),
 ('subscription.view','subscription','See plan and usage'),
 ('subscription.manage','subscription','Request a plan change'),
 ('audit.view','audit','See the audit log'),
 ('notification.view','notification','See notifications')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO roles(tenant_id,code,name,scope,is_system_role) VALUES
 (NULL,'owner','Salon Owner','tenant',true),
 (NULL,'branch_manager','Branch Manager','branch',true),
 (NULL,'receptionist','Receptionist','branch',true),
 (NULL,'service_professional','Service Professional','branch',true),
 (NULL,'cleaner','Cleaner','branch',true)
ON CONFLICT DO NOTHING;

WITH m(code, keys) AS (VALUES
 ('owner', (SELECT array_agg(permission_key) FROM permissions)),
 ('branch_manager', ARRAY['branch.view','service.view','staff.view','staff.schedule.manage','availability.override','booking.view','booking.create','booking.walkin','booking.reschedule','booking.cancel','booking.status.update','payment.record','invoice.view','customer.view','customer.manage','membership.view','membership.sell','review.view','attendance.view','attendance.record','task.manage','report.view','notification.view']),
 ('receptionist', ARRAY['branch.view','service.view','staff.view','booking.view','booking.create','booking.walkin','booking.reschedule','booking.cancel','booking.status.update','payment.record','invoice.view','customer.view','customer.manage','membership.view','membership.sell','review.view','attendance.record','notification.view']),
 ('service_professional', ARRAY['branch.view','service.view','booking.view.own','booking.status.update','attendance.own','notification.view']),
 ('cleaner', ARRAY['task.view.own','attendance.own','notification.view']))
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM m JOIN roles r ON r.code = m.code AND r.tenant_id IS NULL JOIN permissions p ON p.permission_key = ANY(m.keys)
ON CONFLICT DO NOTHING;
