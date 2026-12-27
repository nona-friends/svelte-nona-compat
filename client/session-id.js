// The two local conversations have string IDs outside this namespace.
// These keys are only unique for the lifetime of this offline session.
let sequence = 0;

export function v4() {
    sequence += 1;
    return "local-" + sequence;
}
