-- Demo activity: bookings, payments, invoices, reviews, memberships, attendance, tasks. Run after demo_structure.sql with app.role = platform.
CREATE OR REPLACE FUNCTION seed_activity(p_slug text, p_base int, p_back int, p_fwd int) RETURNS int LANGUAGE plpgsql AS $f$
DECLARE
  v_tid uuid; br record; d int; wd int; n int; i int; v_prof uuid; v_cust uuid; v_start timestamptz; v_end timestamptz; v_dur int; v_sub numeric; v_disc numeric; v_tot numeric;
  v_bk uuid; v_status text; v_src text; r float; v_svcs uuid[]; cnt int; open_t time; close_t time; closed boolean; v_off int; v_pol branch_policies; v_mem uuid; v_pct int;
  v_total int := 0; v_adv numeric; v_inv int := 0; v_created timestamptz; v_pm text; v_end_local time; v_start_local time; v_bal numeric; v_comments text[] := ARRAY['Great haircut, very professional','Clean place and on time','Loved the beard design','Good service, slightly long wait','Excellent, will come again','Friendly staff','Value for money','Perfect fade'];
BEGIN
  SELECT id INTO v_tid FROM tenants WHERE slug = p_slug;
  PERFORM set_config('app.tenant_id', v_tid::text, true);

  INSERT INTO customer_memberships(tenant_id,customer_id,package_id,starts_on,ends_on,remaining_usage,price_snapshot_pkr,benefit_snapshot,status)
  SELECT v_tid, c.id, p.id, current_date - (c.rn*3)::int, current_date - (c.rn*3)::int + p.validity_days, p.session_count - (CASE WHEN p.session_count IS NULL THEN 0 ELSE (c.rn % 3) END), p.price_pkr,
         jsonb_build_object('discount_percent',p.discount_percent,'benefits',p.benefits,'package',p.name), 'active'
  FROM (SELECT id, row_number() OVER (ORDER BY (user_id IS NULL), phone) rn FROM customers WHERE tenant_id = v_tid LIMIT 10) c
  JOIN (SELECT *, row_number() OVER (ORDER BY name) pn, count(*) OVER () pc FROM customer_packages WHERE tenant_id = v_tid) p ON p.pn = 1 + (c.rn % p.pc);

  FOR br IN SELECT id, branch_code FROM branches WHERE tenant_id = v_tid ORDER BY branch_code LOOP
    SELECT * INTO v_pol FROM branch_policies WHERE branch_id = br.id;
    FOR d IN -p_back..p_fwd LOOP
      wd := extract(dow FROM current_date + d)::int;
      SELECT open_time, close_time, is_closed INTO open_t, close_t, closed FROM branch_hours WHERE branch_id = br.id AND weekday = wd;
      CONTINUE WHEN closed;
      n := p_base + floor(random()*5)::int - 2 + (CASE WHEN wd IN (5,6) THEN 3 ELSE 0 END);
      FOR i IN 1..n LOOP
        v_bk := NULL;
        SELECT sp.id INTO v_prof FROM staff_profiles sp JOIN staff_shifts ss ON ss.staff_id = sp.id AND ss.branch_id = br.id AND ss.weekday = wd WHERE sp.status = 'active' ORDER BY random() LIMIT 1;
        CONTINUE WHEN v_prof IS NULL;
        cnt := 1 + (random() > 0.62)::int + (random() > 0.93)::int;
        SELECT array_agg(service_id) INTO v_svcs FROM (SELECT service_id FROM staff_services WHERE staff_id = v_prof AND branch_id = br.id ORDER BY random() LIMIT cnt) q;
        CONTINUE WHEN v_svcs IS NULL;
        SELECT sum(price_pkr), sum(duration_min) INTO v_sub, v_dur FROM services WHERE id = ANY(v_svcs);
        CONTINUE WHEN v_dur > 150;
        v_off := 15 * floor(random() * (((extract(epoch FROM close_t - open_t)/60)::int - v_dur) / 15 + 1))::int;
        v_start_local := open_t + make_interval(mins => v_off);
        IF v_start_local < '14:30'::time AND v_start_local + make_interval(mins => v_dur) > '14:00'::time THEN v_start_local := '14:30'; END IF;
        CONTINUE WHEN v_start_local + make_interval(mins => v_dur) > close_t OR v_start_local + make_interval(mins => v_dur) < v_start_local;
        v_start := ((current_date + d) + v_start_local)::timestamp AT TIME ZONE 'Asia/Karachi';
        v_end := v_start + make_interval(mins => v_dur);
        SELECT id INTO v_cust FROM customers WHERE tenant_id = v_tid ORDER BY random() LIMIT 1;
        r := random();
        v_src := CASE WHEN v_start > now() THEN (CASE WHEN r < 0.75 THEN 'online' ELSE 'phone' END) WHEN r < 0.52 THEN 'online' WHEN r < 0.9 THEN 'walk_in' ELSE 'phone' END;
        r := random();
        IF v_end < now() THEN v_status := CASE WHEN r < 0.86 THEN 'completed' WHEN r < 0.94 THEN 'cancelled' ELSE 'no_show' END;
        ELSIF v_start <= now() THEN v_status := 'in_service';
        ELSE v_status := CASE WHEN r < 0.93 THEN 'confirmed' ELSE 'cancelled' END; END IF;
        SELECT m.id, COALESCE((m.benefit_snapshot->>'discount_percent')::int,0) INTO v_mem, v_pct FROM customer_memberships m WHERE m.tenant_id = v_tid AND m.customer_id = v_cust AND m.status = 'active' AND (v_start::date BETWEEN m.starts_on AND m.ends_on) LIMIT 1;
        v_disc := CASE WHEN v_mem IS NOT NULL THEN floor(v_sub * v_pct / 100) ELSE 0 END; v_tot := v_sub - v_disc;
        v_created := LEAST(v_start - interval '20 minutes', now()) - make_interval(hours => floor(random()*40)::int);
        INSERT INTO bookings(tenant_id,branch_id,customer_id,professional_id,start_at,end_at,source,status,subtotal_pkr,discount_pkr,total_pkr,membership_id,assign_mode,policy_snapshot,created_at)
        VALUES (v_tid,br.id,v_cust,v_prof,v_start,v_end,v_src,v_status,v_sub,v_disc,v_tot,v_mem,CASE WHEN random()<0.4 THEN 'auto' ELSE 'manual' END,
          jsonb_build_object('cancel_window_hrs',v_pol.cancel_window_hrs,'advance_required',v_pol.advance_required,'advance_percent',v_pol.advance_percent,'no_show_policy',v_pol.no_show_policy), v_created)
        ON CONFLICT DO NOTHING RETURNING id INTO v_bk;
        CONTINUE WHEN v_bk IS NULL;
        v_total := v_total + 1;
        INSERT INTO booking_items(tenant_id,booking_id,service_id,professional_id,price_snapshot,duration_snapshot) SELECT v_tid, v_bk, id, v_prof, price_pkr, duration_min FROM services WHERE id = ANY(v_svcs);
        INSERT INTO booking_status_history(tenant_id,booking_id,from_status,to_status,changed_at,note) VALUES (v_tid,v_bk,NULL,'confirmed',v_created,'Booking created ('||v_src||')');
        IF v_status IN ('completed','in_service') THEN
          INSERT INTO booking_status_history(tenant_id,booking_id,from_status,to_status,changed_at) VALUES (v_tid,v_bk,'confirmed','checked_in',v_start - interval '6 minutes'), (v_tid,v_bk,'checked_in','in_service',v_start);
          IF v_status = 'completed' THEN INSERT INTO booking_status_history(tenant_id,booking_id,from_status,to_status,changed_at) VALUES (v_tid,v_bk,'in_service','completed',v_end); END IF;
        ELSIF v_status IN ('cancelled','no_show') THEN
          INSERT INTO booking_status_history(tenant_id,booking_id,from_status,to_status,changed_at,note) VALUES (v_tid,v_bk,'confirmed',v_status,LEAST(v_start - interval '3 hours', now()), CASE v_status WHEN 'cancelled' THEN 'Cancelled by customer' ELSE 'Customer did not arrive' END);
        END IF;
        v_adv := 0;
        IF v_pol.advance_required AND v_src = 'online' AND v_tot > 0 THEN
          v_adv := round(v_tot * v_pol.advance_percent / 100);
          INSERT INTO payments(tenant_id,branch_id,booking_id,amount_pkr,kind,method,status,provider_ref,created_at) VALUES (v_tid,br.id,v_bk,v_adv,'advance','online_gateway',CASE WHEN v_status = 'cancelled' AND random()<0.5 THEN 'refunded' ELSE 'succeeded' END,'MOCK-'||substr(md5(v_bk::text),1,10),v_created);
          IF v_status = 'cancelled' AND random() < 0.5 THEN INSERT INTO payments(tenant_id,branch_id,booking_id,amount_pkr,kind,method,status,provider_ref,created_at) VALUES (v_tid,br.id,v_bk,v_adv,'refund','online_gateway','succeeded','MOCK-RF-'||substr(md5(v_bk::text),1,8),v_created + interval '30 minutes'); END IF;
        END IF;
        IF v_status = 'completed' THEN
          v_inv := v_inv + 1;
          INSERT INTO invoices(tenant_id,booking_id,invoice_no,subtotal_pkr,discount_pkr,total_pkr,issued_at) VALUES (v_tid,v_bk,'INV-'||br.branch_code||'-'||lpad(v_inv::text,5,'0'),v_sub,v_disc,v_tot,v_end);
          v_bal := v_tot - v_adv;
          IF v_bal > 0 THEN
            v_pm := (ARRAY['cash','cash','cash','card','bank_transfer','online_gateway'])[1 + floor(random()*6)::int];
            INSERT INTO payments(tenant_id,branch_id,booking_id,amount_pkr,kind,method,status,provider_ref,created_at) VALUES (v_tid,br.id,v_bk,v_bal,'balance',v_pm,'succeeded',CASE WHEN v_pm <> 'cash' THEN 'TX-'||substr(md5(v_bk::text),1,10) END,v_end);
          END IF;
          IF random() < 0.42 THEN
            INSERT INTO reviews(tenant_id,booking_id,customer_id,rating,comment,created_at) VALUES (v_tid,v_bk,v_cust,
              CASE WHEN random()<0.5 THEN 5 WHEN random()<0.6 THEN 4 WHEN random()<0.6 THEN 3 WHEN random()<0.6 THEN 2 ELSE 1 END, v_comments[1+floor(random()*8)::int], v_end + interval '3 hours');
          END IF;
        END IF;
        IF v_status = 'confirmed' AND v_start < now() + interval '3 days' THEN
          INSERT INTO notifications(tenant_id,recipient_user_id,customer_id,booking_id,event_type,channel,message,status,sent_at,created_at)
            SELECT v_tid, c.user_id, c.id, v_bk, 'booking_confirmed', 'in_app', 'Your appointment on '||to_char(v_start AT TIME ZONE 'Asia/Karachi','Dy DD Mon HH24:MI')||' at '||br.branch_code||' is confirmed.', 'sent', v_created, v_created FROM customers c WHERE c.id = v_cust AND c.user_id IS NOT NULL;
          INSERT INTO notifications(tenant_id,recipient_user_id,booking_id,event_type,channel,message,status,sent_at,created_at)
            SELECT v_tid, sp.user_id, v_bk, 'booking_new', 'in_app', 'New booking '||to_char(v_start AT TIME ZONE 'Asia/Karachi','Dy DD Mon HH24:MI'), 'sent', v_created, v_created FROM staff_profiles sp WHERE sp.id = v_prof;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- attendance for the last 14 days (kiosk punches), with a few late arrivals
  CREATE TEMP TABLE IF NOT EXISTS att_days(staff_id uuid, branch_id uuid, code text, day date, o_t time, c_t time, late int) ON COMMIT DROP;
  TRUNCATE att_days;
  INSERT INTO att_days
  SELECT sp.id, sb.branch_id, b.branch_code, (current_date - g), bh.open_time, bh.close_time, (CASE WHEN random() < 0.12 THEN 10 + floor(random()*35)::int ELSE floor(random()*8)::int - 8 END)
  FROM staff_profiles sp JOIN staff_branches sb ON sb.staff_id = sp.id JOIN branches b ON b.id = sb.branch_id CROSS JOIN generate_series(0,14) g
  JOIN branch_hours bh ON bh.branch_id = sb.branch_id AND bh.weekday = extract(dow FROM current_date - g)::int AND NOT bh.is_closed
  WHERE sp.tenant_id = v_tid AND random() < 0.94
    AND (sp.job_designation NOT IN ('Barber','Hair Stylist','Spa Therapist') OR EXISTS (SELECT 1 FROM staff_shifts s WHERE s.staff_id = sp.id AND s.weekday = extract(dow FROM current_date - g)::int));
  INSERT INTO attendance_logs(tenant_id,branch_id,staff_id,device_id,event_type,event_time,source)
    SELECT v_tid, branch_id, staff_id, code||'-KIOSK', 'check_in', ((day + o_t)::timestamp AT TIME ZONE 'Asia/Karachi') + make_interval(mins => late), 'device' FROM att_days WHERE ((day + o_t)::timestamp AT TIME ZONE 'Asia/Karachi') + make_interval(mins => late) < now();
  INSERT INTO attendance_logs(tenant_id,branch_id,staff_id,device_id,event_type,event_time,source)
    SELECT v_tid, branch_id, staff_id, code||'-KIOSK', 'check_out', ((day + c_t)::timestamp AT TIME ZONE 'Asia/Karachi') + make_interval(mins => floor(random()*25)::int), 'device' FROM att_days WHERE ((day + c_t)::timestamp AT TIME ZONE 'Asia/Karachi') < now();

  -- cleaning tasks
  INSERT INTO cleaning_tasks(tenant_id,branch_id,assigned_to,title,due_at,status,completed_at)
    SELECT v_tid, sb.branch_id, sp.id, t.title, ((current_date + g) + t.at)::timestamp AT TIME ZONE 'Asia/Karachi',
           CASE WHEN (((current_date + g) + t.at)::timestamp AT TIME ZONE 'Asia/Karachi') < now() AND random() < 0.92 THEN 'done' ELSE 'open' END,
           CASE WHEN (((current_date + g) + t.at)::timestamp AT TIME ZONE 'Asia/Karachi') < now() THEN ((current_date + g) + t.at)::timestamp AT TIME ZONE 'Asia/Karachi' + interval '20 minutes' END
    FROM staff_profiles sp JOIN staff_branches sb ON sb.staff_id = sp.id CROSS JOIN generate_series(-4,1) g
    CROSS JOIN (VALUES ('Sanitise chairs and tools','11:30'::time),('Mop floors and wash basins','15:00'::time),('Restock towels and products','18:00'::time)) t(title, at)
    WHERE sp.tenant_id = v_tid AND sp.job_designation = 'Cleaner';
  UPDATE cleaning_tasks SET completed_at = NULL, status = 'open' WHERE tenant_id = v_tid AND status = 'open';

  -- approved leave in the future
  INSERT INTO time_off(tenant_id,branch_id,staff_id,start_at,end_at,reason,status)
    SELECT v_tid, sb.branch_id, sp.id, ((current_date + p_fwd + 3 + (row_number() OVER ())::int) + '11:00'::time)::timestamp AT TIME ZONE 'Asia/Karachi', ((current_date + p_fwd + 3 + (row_number() OVER ())::int) + '20:00'::time)::timestamp AT TIME ZONE 'Asia/Karachi',
           (ARRAY['Annual leave','Family event','Medical appointment'])[1+floor(random()*3)::int], 'approved'
    FROM staff_profiles sp JOIN staff_branches sb ON sb.staff_id = sp.id WHERE sp.tenant_id = v_tid AND sp.job_designation IN ('Barber','Hair Stylist','Spa Therapist') ORDER BY random() LIMIT 5;

  INSERT INTO audit_logs(tenant_id,actor_id,action,target_type,target_id,metadata,created_at)
    SELECT v_tid, (SELECT user_id FROM tenant_memberships WHERE tenant_id = v_tid AND is_owner LIMIT 1), 'role.assigned', 'user', ura.user_id::text, jsonb_build_object('role', r.code, 'branch_id', ura.branch_id), now() - interval '60 days' + (random()*20) * interval '1 day'
    FROM user_role_assignments ura JOIN roles r ON r.id = ura.role_id WHERE ura.tenant_id = v_tid;
  RETURN v_total;
END $f$;
