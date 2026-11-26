export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.\w+$/.test(spec)) spec += '.js';
  return next(spec, ctx);
}
