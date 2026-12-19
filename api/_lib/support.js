// Shared by api/support-request.js and api/support-status.js.
//
// Help requests live on a GHL pipeline named "Client Support" in the Creatively
// Grow location. Nothing is stored anywhere else (no Supabase, no database).
//
// The client's private status link carries the opportunity id plus a signature,
// so no lookup table is needed and a link cannot be guessed or edited to show
// someone else's request.
const crypto = require('crypto');

const PIPELINE_NAME = 'Client Support';
const STATUS_BASE = 'https://creativelygrow.com/help';

const ghlHeaders = () => ({
  Authorization: `Bearer ${process.env.GHL_PIT}`,
  Version: '2021-07-28',
  'Content-Type': 'application/json',
});

const signature = (oppId) =>
  crypto.createHmac('sha256', process.env.SUPPORT_LINK_SECRET).update(oppId).digest('base64url').slice(0, 22);

const makeToken = (oppId) => `${oppId}.${signature(oppId)}`;

// Returns the opportunity id, or null when the token is malformed or forged.
const readToken = (token) => {
  const [oppId, sig] = String(token || '').split('.');
  if (!oppId || !sig || !/^[A-Za-z0-9]{10,40}$/.test(oppId)) return null;
  const expected = Buffer.from(signature(oppId));
  const given = Buffer.from(sig);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? oppId : null;
};

const statusUrl = (oppId) => `${STATUS_BASE}?t=${encodeURIComponent(makeToken(oppId))}`;

// The pipeline is looked up by name so Devon can manage it in GHL without
// anyone copying ids into Vercel. Stages come back in board order.
async function getPipeline() {
  const url = `https://services.leadconnectorhq.com/opportunities/pipelines?locationId=${encodeURIComponent(process.env.GHL_LOCATION_ID)}`;
  const resp = await fetch(url, { headers: ghlHeaders() });
  if (!resp.ok) throw new Error(`pipelines lookup failed ${resp.status} ${await resp.text()}`);
  const { pipelines = [] } = await resp.json();
  const pipeline = pipelines.find((p) => p.name.trim().toLowerCase() === PIPELINE_NAME.toLowerCase());
  if (!pipeline) throw new Error(`no "${PIPELINE_NAME}" pipeline in GHL`);
  pipeline.stages = [...pipeline.stages].sort((a, b) => a.position - b.position);
  return pipeline;
}

module.exports = { ghlHeaders, makeToken, readToken, statusUrl, getPipeline };
