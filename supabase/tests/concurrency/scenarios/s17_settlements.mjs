import { runConcurrent } from "../lib/db.mjs";

export default [
  {
    id: 17,
    name: "scheduled settlement ticks race without duplicate daily runs or processing",
    iterations: 1,
    async run(ctx) {
      const actor = ctx.fx.base.admin;
      const roleClaim = JSON.stringify({ role: "service_role" });
      await ctx.admin.q("select set_config('request.jwt.claims', $1, false)", [roleClaim]);

      try {
        await ctx.admin.q(`insert into user_roles (user_id, role) values ($1, 'finance') on conflict do nothing`, [actor]);
        await ctx.admin.q(
          `select admin_update_settlement_schedule('vendor', true, '00:00', $1)`,
          [actor],
        );

        const first = await runConcurrent(ctx.gate, [
          { sess: ctx.s(0), as: "service", sql: "select settlement_schedule_tick()" },
          { sess: ctx.s(1), as: "service", sql: "select settlement_schedule_tick()" },
          { sess: ctx.s(2), as: "service", sql: "select settlement_schedule_tick()" },
        ]);
        ctx.check(first.every((result) => result.ok), "all concurrent enqueue/claim ticks complete", first);

        const { rows: runsAfterClaim } = await ctx.admin.q(
          `select id, status, attempt_count from settlement_scheduled_runs
           where owner_type = 'vendor' and run_date = (now() at time zone 'Africa/Lagos')::date`,
        );
        ctx.check(runsAfterClaim.length === 1, "one durable vendor run exists for today's schedule", runsAfterClaim);
        ctx.check(["claimed", "succeeded"].includes(runsAfterClaim[0]?.status) && runsAfterClaim[0]?.attempt_count === 1,
          "only one worker claims the daily run", runsAfterClaim[0]);

        const second = await runConcurrent(ctx.gate, [
          { sess: ctx.s(3), as: "service", sql: "select settlement_schedule_tick()" },
          { sess: ctx.s(4), as: "service", sql: "select settlement_schedule_tick()" },
          { sess: ctx.s(5), as: "service", sql: "select settlement_schedule_tick()" },
        ]);
        ctx.check(second.every((result) => result.ok), "all concurrent processing ticks complete", second);

        const { rows: history } = await ctx.admin.q(
          `select status, attempt_count from settlement_scheduled_runs where id = $1`,
          [runsAfterClaim[0]?.id],
        );
        const { rows: events } = await ctx.admin.q(
          `select event_type, count(*)::int count from settlement_scheduled_run_events
           where run_id = $1 group by event_type`,
          [runsAfterClaim[0]?.id],
        );
        const eventCounts = Object.fromEntries(events.map((event) => [event.event_type, event.count]));
        ctx.check(history[0]?.status === "succeeded", "exactly one worker completes the simulation run", history[0]);
        ctx.check(history[0]?.attempt_count === 1, "concurrent retry does not increment the claim attempt", history[0]);
        ctx.check(eventCounts.enqueued === 1 && eventCounts.claimed === 1 && eventCounts.started === 1 && eventCounts.completed === 1,
          "run history records one enqueue, claim, start and completion", eventCounts);
        ctx.stat("concurrent_workers", first.length + second.length);
      } finally {
        await ctx.admin.q(`select admin_update_settlement_schedule('vendor', false, '00:01', $1)`, [actor]).catch(() => undefined);
        await ctx.admin.q("select set_config('request.jwt.claims', '', false)");
      }
    },
  },
];
