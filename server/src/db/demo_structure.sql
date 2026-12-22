-- Demo tenants, branches, services, people, packages. Run with app.role = platform. All passwords: @12345678
SELECT setseed(0.37);
DO $demo$
DECLARE
  pw text := crypt('@12345678', gen_salt('bf', 8));
  fn text[] := ARRAY['Ahsan','Danish','Faisal','Bilal','Hamza','Imran','Kamran','Usman','Hassan','Zain','Talha','Saad','Owais','Junaid','Rehan','Shahzaib','Waqas','Adnan','Fahad','Haris','Salman','Naveed','Arslan','Moiz','Taimoor','Yasir','Zeeshan','Asad','Raza','Sheraz','Ayaan','Hammad','Mubashir','Sami','Farhan','Zubair','Nabeel','Irfan','Mudassir','Shoaib'];
  ln text[] := ARRAY['Raza','Iqbal','Khan','Ahmed','Sheikh','Qureshi','Butt','Malik','Ansari','Siddiqui','Memon','Chaudhry','Hussain','Baig','Farooqui','Mirza','Shah','Abbasi','Rizvi','Zaidi','Lodhi','Javed','Aslam','Tariq'];
  t record; b record; s record; i int; k int; v_plan uuid; v_tid uuid; v_bid uuid; v_uid uuid; v_sid uuid; v_cat uuid; v_role uuid; v_name text; v_dom text; v_idx int := 0; n int;
  v_designation text; v_code text; v_email text; v_roleCode text;
BEGIN
  INSERT INTO users(email,password_hash,full_name,phone,is_super_admin) VALUES ('superadmin@groomslots.com',pw,'GroomSlots Super Admin','0300-0000000',true) ON CONFLICT DO NOTHING;

  FOR t IN SELECT * FROM (VALUES
    ('xypex-studio','Xypex Studio','Xypex Studio (Pvt) Ltd','premium','xypexstudio.com','Karachi','Premium grooming studio with four branches across Karachi.',1.0),
    ('glow-theory','Glow Theory','Glow Theory Salon','standard','glowtheory.com','Karachi','Modern barber and styling salon with two branches.',0.9),
    ('evolve','Evolve','Evolve Men''s Salon','free','evolvesalon.com','Karachi','Neighbourhood barber shop, one branch.',0.8)
  ) AS x(slug,name,legal,plan,dom,city,descr,mult) LOOP
    SELECT id INTO v_plan FROM saas_plans WHERE code = t.plan;
    INSERT INTO tenants(plan_id,name,legal_name,slug,status,contact_email,contact_phone,city,description)
      VALUES (v_plan,t.name,t.legal,t.slug,'active','info@'||t.dom,'021-3'||lpad((100000+v_idx*1111)::text,7,'0'),t.city,t.descr) RETURNING id INTO v_tid;
    INSERT INTO tenant_subscriptions(tenant_id,plan_id,billing_cycle,price_snapshot_pkr,starts_on,status)
      SELECT v_tid, v_plan, 'monthly', monthly_price_pkr, date_trunc('month', current_date - 60)::date, 'active' FROM saas_plans WHERE id = v_plan;
    PERFORM set_config('app.tenant_id', v_tid::text, true);
    v_idx := v_idx + 1;

    -- owner
    INSERT INTO users(email,password_hash,full_name,phone) VALUES ('owner@'||t.dom,pw, CASE t.slug WHEN 'xypex-studio' THEN 'Muhammad Shayan' WHEN 'glow-theory' THEN 'Arham Nadeem' ELSE 'Kashif Mehmood' END, '0300-100'||lpad(v_idx::text,4,'0')) RETURNING id INTO v_uid;
    INSERT INTO tenant_memberships(tenant_id,user_id,is_owner) VALUES (v_tid,v_uid,true);
    INSERT INTO user_role_assignments(tenant_id,user_id,role_id,branch_id) SELECT v_tid,v_uid,id,NULL FROM roles WHERE code='owner' AND tenant_id IS NULL;

    -- categories and services
    FOR s IN SELECT * FROM (VALUES
      ('Hair','Haircut',30,800,'{Barber,"Hair Stylist"}',true),('Hair','Kids Haircut',20,500,'{Barber,"Hair Stylist"}',true),('Hair','Hair Colour',60,2500,'{"Hair Stylist"}',t.slug<>'evolve'),
      ('Hair','Hair Wash & Styling',25,600,'{Barber,"Hair Stylist"}',true),('Beard','Beard Trim',20,400,'{Barber}',true),('Beard','Clean Shave',20,350,'{Barber}',true),
      ('Beard','Beard Design',30,600,'{Barber}',t.slug<>'evolve'),('Skin','Facial',45,1500,'{"Hair Stylist","Spa Therapist"}',t.slug<>'evolve'),('Skin','Face Cleanup',30,1000,'{"Hair Stylist","Spa Therapist"}',true),
      ('Spa','Head Massage',30,900,'{Barber,"Spa Therapist"}',true),('Spa','Body Massage',60,3500,'{"Spa Therapist"}',t.slug='xypex-studio'),('Spa','Manicure',40,1200,'{"Spa Therapist"}',t.slug<>'evolve'),('Spa','Pedicure',45,1400,'{"Spa Therapist"}',t.slug<>'evolve'),
      ('Combo','Groom Package',120,6000,'{Barber,"Hair Stylist"}',t.slug<>'evolve')
    ) AS q(cat,name,dur,price,des,incl) WHERE incl LOOP
      INSERT INTO service_categories(tenant_id,name) VALUES (v_tid,s.cat) ON CONFLICT DO NOTHING;
      SELECT id INTO v_cat FROM service_categories WHERE tenant_id=v_tid AND name=s.cat;
      INSERT INTO services(tenant_id,category_id,name,duration_min,buffer_min,price_pkr,eligible_designations,description)
        VALUES (v_tid,v_cat,s.name,s.dur,0,round(s.price*t.mult/50)*50,s.des::text[],s.cat||' service');
    END LOOP;

    -- packages (customer memberships, Table 9.5; Free plan gets the basic setup only)
    INSERT INTO customer_packages(tenant_id,name,kind,price_pkr,validity_days,discount_percent,session_count,benefits)
      SELECT v_tid,x.name,x.kind,x.price,x.vd,x.disc,x.sess,x.ben FROM (VALUES
       ('Monthly Basic','monthly',2500,30,10,NULL::int,'10% off eligible services','free'),
       ('Monthly Plus','monthly',4500,30,15,NULL,'15% off and one complimentary add-on','standard'),
       ('Annual Grooming','yearly',24000,365,10,NULL,'10% off eligible services and priority booking window','standard'),
       ('Custom Sessions','custom',6000,90,0,5,'Five eligible haircut sessions','premium')) AS x(name,kind,price,vd,disc,sess,ben,minplan)
      WHERE (t.plan='premium') OR (t.plan='standard' AND x.minplan IN ('free','standard')) OR (t.plan='free' AND x.minplan='free');

    -- branches
    FOR b IN SELECT * FROM (VALUES
      ('XYP-01','DHA Phase 6','Khayaban-e-Shamsheer, DHA Phase 6','xypex-studio'),('XYP-02','Clifton Block 5','Boat Basin, Clifton Block 5','xypex-studio'),
      ('XYP-03','Gulshan-e-Iqbal','Block 13-D, Gulshan-e-Iqbal','xypex-studio'),('XYP-04','North Nazimabad','Block H, North Nazimabad','xypex-studio'),
      ('GLO-01','Bahadurabad','Bahadurabad Chowrangi','glow-theory'),('GLO-02','PECHS','Tariq Road, PECHS','glow-theory'),('EVO-01','Saddar','Zaib-un-Nisa Street, Saddar','evolve')
    ) AS q(code,name,addr,slug) WHERE q.slug = t.slug LOOP
      INSERT INTO branches(tenant_id,branch_code,name,address,city,phone) VALUES (v_tid,b.code,b.name,b.addr,'Karachi','021-3'||lpad((200000+ascii(b.code)*37 + ascii(right(b.code,1))*11)::text,7,'0')) RETURNING id INTO v_bid;
      INSERT INTO branch_hours(tenant_id,branch_id,weekday,open_time,close_time,is_closed)
        SELECT v_tid,v_bid,d, CASE t.slug WHEN 'evolve' THEN '10:00' ELSE '11:00' END::time, CASE t.slug WHEN 'xypex-studio' THEN '21:00' WHEN 'glow-theory' THEN '20:30' ELSE '20:00' END::time, (t.slug='evolve' AND d=5)
        FROM generate_series(0,6) d;
      INSERT INTO branch_policies(tenant_id,branch_id,cancel_window_hrs,advance_required,advance_percent,buffer_min,slot_hold_min,no_show_policy)
        VALUES (v_tid,v_bid, CASE t.slug WHEN 'glow-theory' THEN 4 ELSE 2 END, t.slug='xypex-studio', 30, CASE t.slug WHEN 'evolve' THEN 5 ELSE 0 END, 10, CASE t.slug WHEN 'xypex-studio' THEN 'advance_kept' WHEN 'glow-theory' THEN 'warning_only' ELSE 'advance_refunded' END);
      INSERT INTO branch_services(tenant_id,branch_id,service_id) SELECT v_tid,v_bid,id FROM services WHERE tenant_id=v_tid;

      -- staffing per Table 1.3
      FOR k IN 1..(CASE WHEN t.slug='xypex-studio' AND b.code='XYP-01' THEN 6 WHEN t.slug='xypex-studio' THEN 6 ELSE 5 END) LOOP
        v_designation := CASE
          WHEN t.slug='xypex-studio' THEN (ARRAY['Branch Manager','Receptionist','Cleaner',
              CASE b.code WHEN 'XYP-01' THEN 'Barber' ELSE 'Barber' END,
              CASE b.code WHEN 'XYP-01' THEN 'Barber' WHEN 'XYP-04' THEN 'Spa Therapist' ELSE 'Hair Stylist' END,
              CASE b.code WHEN 'XYP-01' THEN 'Hair Stylist' WHEN 'XYP-02' THEN 'Spa Therapist' WHEN 'XYP-03' THEN 'Spa Therapist' ELSE 'Hair Stylist' END])[k]
          ELSE (ARRAY['Receptionist','Cleaner','Barber','Barber','Barber'])[k] END;
        v_roleCode := CASE v_designation WHEN 'Branch Manager' THEN 'branch_manager' WHEN 'Receptionist' THEN 'receptionist' WHEN 'Cleaner' THEN 'cleaner' ELSE 'service_professional' END;
        n := (SELECT count(*) FROM staff_profiles WHERE tenant_id=v_tid AND job_designation=v_designation AND id IN (SELECT staff_id FROM staff_branches WHERE branch_id=v_bid)) + 1;
        v_email := CASE v_designation WHEN 'Branch Manager' THEN 'manager' WHEN 'Receptionist' THEN 'reception' WHEN 'Cleaner' THEN 'cleaner' WHEN 'Barber' THEN 'barber'||n WHEN 'Hair Stylist' THEN 'stylist'||n ELSE 'spa'||n END || '.' || lower(replace(b.code,'-','')) || '@' || t.dom;
        v_name := fn[1 + (ascii(v_email) * 7 + k * 13 + v_idx * 5 + length(v_email) * 3 + n) % 40] || ' ' || ln[1 + (k * 5 + ascii(right(b.code,1)) + v_idx * 11 + n * 3) % 24];
        INSERT INTO users(email,password_hash,full_name,phone) VALUES (v_email,pw,v_name,'03'||(10 + (v_idx*3 + k) % 40)::text||'-'||lpad((1000000 + (ascii(v_email)*7919 + k*104729 + ascii(right(b.code,1))*31) % 8999999)::text,7,'0')) RETURNING id INTO v_uid;
        INSERT INTO tenant_memberships(tenant_id,user_id) VALUES (v_tid,v_uid);
        INSERT INTO staff_profiles(tenant_id,user_id,employee_code,job_designation,hire_date,bio)
          VALUES (v_tid,v_uid,b.code||'-E'||lpad(k::text,2,'0'),v_designation,current_date - (200 + k*37 + v_idx*11),NULL) RETURNING id INTO v_sid;
        INSERT INTO staff_branches(tenant_id,staff_id,branch_id) VALUES (v_tid,v_sid,v_bid);
        INSERT INTO user_role_assignments(tenant_id,user_id,role_id,branch_id) SELECT v_tid,v_uid,id,v_bid FROM roles WHERE code=v_roleCode AND tenant_id IS NULL;
        IF v_roleCode = 'service_professional' THEN
          INSERT INTO staff_services(tenant_id,branch_id,staff_id,service_id)
            SELECT v_tid,v_bid,v_sid,sv.id FROM services sv WHERE sv.tenant_id=v_tid AND v_designation = ANY(sv.eligible_designations);
          -- six working days; the weekly off day rotates by person
          INSERT INTO staff_shifts(tenant_id,branch_id,staff_id,weekday,start_time,end_time,break_start,break_end)
            SELECT v_tid,v_bid,v_sid,d, (SELECT open_time FROM branch_hours WHERE branch_id=v_bid AND weekday=d), (SELECT close_time FROM branch_hours WHERE branch_id=v_bid AND weekday=d), '14:00','14:30'
            FROM generate_series(0,6) d WHERE d <> (k + v_idx) % 7 AND NOT EXISTS (SELECT 1 FROM branch_hours WHERE branch_id=v_bid AND weekday=d AND is_closed);
        END IF;
      END LOOP;
    END LOOP;

    -- customers: 5 with login accounts, plus a wider walk-in / phone customer book
    FOR k IN 1..5 LOOP
      INSERT INTO users(email,password_hash,full_name,phone) VALUES ('customer'||k||'@'||t.dom,pw, fn[1+(k*7+v_idx*3)%40]||' '||ln[1+(k*5+v_idx*7)%24], '0333-'||v_idx||'00000'||k) RETURNING id INTO v_uid;
      INSERT INTO customers(tenant_id,user_id,full_name,phone,email,communication_pref) SELECT v_tid,id,full_name,phone,email,'email' FROM users WHERE id=v_uid;
    END LOOP;
    INSERT INTO customers(tenant_id,full_name,phone,email,communication_pref)
      SELECT v_tid, fn[1+(g*11+v_idx*7)%40]||' '||ln[1+(g*7+v_idx*3)%24], '03'||(10+(g*7+v_idx)%40)||'-'||lpad((2000000 + g*7321 + v_idx*13331)::text,7,'0'),
             CASE WHEN g%3=0 THEN 'client'||g||'@mail.example' END, (ARRAY['in_app','sms','whatsapp','email'])[1+g%4]
      FROM generate_series(1,(CASE t.slug WHEN 'xypex-studio' THEN 140 WHEN 'glow-theory' THEN 80 ELSE 45 END)) g ON CONFLICT DO NOTHING;
    INSERT INTO audit_logs(tenant_id,action,target_type,target_id,metadata) VALUES (v_tid,'tenant.created','tenant',v_tid::text,jsonb_build_object('plan',t.plan,'slug',t.slug));
  END LOOP;
  PERFORM set_config('app.tenant_id','',true);
END $demo$;
