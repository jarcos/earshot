// Grants microphone access to the extension once; the side panel can't show the prompt itself.
const result = document.getElementById('result');

document.getElementById('grant').addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    result.textContent = 'Done. You can close this tab and press "Listen" again.';
    setTimeout(() => window.close(), 2500);
  } catch (err) {
    result.textContent = `Permission not granted (${err.name}). Check the site settings for this page in Chrome and try again.`;
  }
});
