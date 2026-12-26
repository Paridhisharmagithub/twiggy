function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>).sort().reduce((result, key) => {
      (result as Record<string, unknown>)[key] = stableValue((value as Record<string, unknown>)[key]);
      return result;
    }, {} as Record<string, unknown>);
  }
  return value;
}

export function toolInvocationKey(name: string, args: unknown) {
  return JSON.stringify([name, stableValue(args)]);
}

export class RequestToolCache {
  private readonly values = new Map<string, unknown>();

  get(name: string, args: unknown) {
    const key = toolInvocationKey(name, args);
    return this.values.has(key) ? { found: true, value: this.values.get(key) } : { found: false, value: undefined };
  }

  set(name: string, args: unknown, value: unknown) {
    this.values.set(toolInvocationKey(name, args), value);
  }
}
