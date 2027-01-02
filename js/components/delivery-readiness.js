/**
 * Whether customers can order to a state, and what an administrator must do next if
 * they cannot. From the same four conditions as the API: state, area, method and fee.
 */

/**
 * @param {object} config The answer of GET /admin/delivery
 * @param {{ state: string, isActive: boolean }} state
 * @returns {{ status: 'on'|'off'|'not-ready', missing: string[], next: null | { action: string, area?: object, method?: object } }}
 */
export function checkReadiness({ areas, methods, rates }, state) {
  const ownAreas = areas.filter((a) => a.state === state.state);
  const onAreas = ownAreas.filter((a) => a.isActive);
  const onMethods = methods.filter((m) => m.isActive);
  // What is switched off can still have its fees, so a fee is not called missing because of that.
  const pairs = (onAreas.length > 0 ? onAreas : ownAreas).flatMap((area) => (onMethods.length > 0 ? onMethods : methods).map((method) => ({ area, method })));
  const rateOf = ({ area, method }) => rates.find((r) => r.areaId === area.id && r.methodId === method.id);

  const steps = [];
  if (onMethods.length === 0) steps.push(methods.length === 0 ? { missing: 'method', action: 'add-method' } : { missing: 'method (switched off)', action: 'switch-method', method: methods[0] });
  if (onAreas.length === 0) steps.push(ownAreas.length === 0 ? { missing: 'area', action: 'add-area' } : { missing: 'area (switched off)', action: 'switch-area', area: ownAreas[0] });
  if (!pairs.some((pair) => rateOf(pair)?.isActive)) {
    const saved = pairs.find(rateOf);
    steps.push({ missing: saved ? 'fee (not offered)' : 'fee', action: 'set-fee', ...(saved || pairs[0]) });
  }

  const [next = null] = steps;
  return { status: !state.isActive ? 'off' : next ? 'not-ready' : 'on', missing: steps.map((s) => s.missing), next };
}
