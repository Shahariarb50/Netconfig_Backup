import express from 'express';
import { assertAgent, completeAgentJob, nextAgentJob } from '../services/agentJobs.js';

const router = express.Router();
router.use(assertAgent);

router.get('/job', (req, res) => {
  res.json({ job: nextAgentJob() });
});

router.post('/job/:id/result', (req, res) => {
  completeAgentJob(req.params.id, req.body);
  res.json({ ok: true });
});

export default router;
