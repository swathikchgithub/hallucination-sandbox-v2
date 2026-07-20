const port = process.env.PORT || 3000;
const base = `http://localhost:${port}`;

console.log(`
Starting dev server — once it's ready, open:

  ${base}/            Evaluate     (needs Vercel Sandbox creds — see README)
  ${base}/fleet        Fleet Orchestrator   (simulate mode: zero setup)
  ${base}/anomaly      Anomaly Detector     (zero setup)
  ${base}/regression   Regression Isolation (zero setup)

No Vercel account? /fleet (simulate), /anomaly, and /regression all run
fully offline with deterministic sample data — start there.
`);
