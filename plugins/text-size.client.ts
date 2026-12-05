export default defineNuxtPlugin(() => {
  // Hydrate persisted typography & reading comfort preferences on every load.
  useTextSize()
  useReadingComfort()
})
