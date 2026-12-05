import { body, respond } from "../../../lib/respond.ts";
import { graze } from "../../../lib/scores.ts";

export const POST = (req: Request) =>
  respond(async () => {
    const b = await body(req);
    return graze(b.session, b.seq, b.x, b.z, b.action, b.id, b.level, b.life);
  });
