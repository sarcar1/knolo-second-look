// The two proposed versions need three helpers that @knolo/core does not export
// from its public entry point. Load them from the installed package, so the
// subjects run on the same tokenizer as the published function they replace.
const entry = import.meta.resolve('@knolo/core');
const { normalize, tokenize } = await import(new URL('./tokenize.js', entry));
const { expandLabelToTerms } = await import(
  new URL('./graph/claim_graph.js', entry)
);

export { expandLabelToTerms, normalize, tokenize };
