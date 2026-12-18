// Summary of the pre-build feasibility experiment (local CKB devnet, unmodified fnn v0.10.1).
// Raw evidence: docs/results/devnet-feasibility/evidence.jsonl in the repository.
export const DEVNET = {
  link: "https://github.com/Femtech-web/tillshare/tree/main/docs/results/devnet-feasibility",
  summary:
    "Before writing product code we ran the mechanism on six unmodified Fiber v0.10.1 nodes on a local CKB devnet: 37 protected sales, attack tests, crashes, a force close and on-chain settlement. The settlement design was kept only because these passed.",
  results: [
    { test: "Core protected sale", result: "183 ms, balances exact to the shannon" },
    { test: "Store settles with a guessed secret", result: "Refused: hash mismatch" },
    { test: "Brand underpaid 70 of 80", result: "Refused; no secret released" },
    { test: "Store cancels after paying the brand", result: "Refused by the node" },
    { test: "Store crashes after paying the brand", result: "Settled itself on restart" },
    { test: "Store force-closes its channel", result: "Claimed on-chain; customer leg completed in ~299 s" },
    { test: "8 brand payments from 699 CKB", result: "Exactly as predicted; 12 sales in 775 ms" },
    { test: "Brand pays its own supplier", result: "500 CKB from proceeds; capacity 60 → 560 CKB" },
  ],
};
