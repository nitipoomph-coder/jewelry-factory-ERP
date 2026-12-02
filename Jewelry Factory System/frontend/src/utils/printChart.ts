export function printChartDashboard(docTitle?: string): void {
  const originalTitle = document.title;
  if (docTitle) document.title = docTitle;

  // Make Recharts measure its size again before printing
  window.dispatchEvent(new Event('resize'));

  // Wait 1 frame for the re-render before opening the print dialog
  requestAnimationFrame(() => {
    window.print();
  });

  if (docTitle) {
    window.addEventListener('afterprint', () => {
      document.title = originalTitle;
    }, { once: true });
  }
}
