const mockSdkUrl = new URL('./mockSdk.js', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'sdk' || specifier.startsWith('sdk/')) {
    return { shortCircuit: true, url: mockSdkUrl };
  }
  return nextResolve(specifier, context);
}
