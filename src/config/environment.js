// Pure environment parsing. Keep process.env access at the composition boundary.
export function readDigits(env, name, required = false) {
  const value = env[name] || '';
  if ((required && !value) || (value && !/^\\d{8,16}$/.test(value))) {
    throw new Error(name + ' must contain international digits without +');
  }
  return value;
}

export function readInteger(env, name, fallback, min, max) {
  const value = Number(env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error('Invalid ' + name);
  }
  return value;
}
