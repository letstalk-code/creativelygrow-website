// Powers the private status view on creativelygrow.com/help?t=<token>.
// The token is checked before GHL is asked anything, and only the stage and
// dates go back: no contact details, notes or other clients' cards.
const { ghlHeaders, readToken, getPipeline } = require('./_lib/support');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });
  res.setHeader('Cache-Control', 'no-store');

  const oppId = readToken(req.query && req.query.t);
  if (!oppId) return res.status(404).json({ error: 'not found' });

  try {
    const [oppResp, pipeline] = await Promise.all([
      fetch(`https://services.leadconnectorhq.com/opportunities/${encodeURIComponent(oppId)}`, { headers: ghlHeaders() }),
      getPipeline(),
    ]);
    if (oppResp.status === 404) return res.status(404).json({ error: 'not found' });
    if (!oppResp.ok) {
      console.error('opportunity lookup failed', oppResp.status, await oppResp.text());
      return res.status(502).json({ error: 'lookup failed' });
    }
    const { opportunity: opp } = await oppResp.json();
    // A deleted card, or one moved to another pipeline, is no longer a help request.
    if (!opp || opp.pipelineId !== pipeline.id) return res.status(404).json({ error: 'not found' });

    const stages = pipeline.stages.map((s) => s.name);
    let current = pipeline.stages.findIndex((s) => s.id === opp.pipelineStageId);
    // Marking the card Won in GHL also counts as resolved.
    if (opp.status === 'won') current = stages.length - 1;

    return res.status(200).json({
      title: opp.name,
      stages,
      current: Math.max(current, 0),
      closed: opp.status === 'lost' || opp.status === 'abandoned',
      submitted: opp.createdAt,
      updated: opp.lastStageChangeAt || opp.updatedAt,
    });
  } catch (err) {
    console.error('support-status error', err);
    return res.status(500).json({ error: 'server error' });
  }
};
