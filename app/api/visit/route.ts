import { countVisit } from '../../../lib/scores.ts';

export function POST(req: Request) {
  const event = new URL(req.url).searchParams.get('event');
  if (event !== 'landing' && event !== 'play') return new Response(null, { status: 400 });
  if (req.headers.get('sec-fetch-site') === 'cross-site') return new Response(null, { status: 403 });
  countVisit(event);
  return new Response(null, { status: 204 });
}
