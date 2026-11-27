import type { Register } from 'claude-code'

// Scaffold only: the mod loads and does nothing yet. Phase 2 adds the pure
// logic in ./lib, Phase 3 the /viz pane and demo. Every hook added later is
// passive: it records, then returns `next(e)` with the event untouched.
export const register: Register = () => {}
