/** Arrow and Home/End navigation for segmented button radio groups. Activation follows focus. */
export function bindRadioKeys(group: HTMLElement | null): void {
    group?.addEventListener('keydown', (event) => {
        const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]:enabled'));
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        let next: number;
        switch (event.key) {
            case 'ArrowRight': case 'ArrowDown': next = (index + 1) % buttons.length; break;
            case 'ArrowLeft': case 'ArrowUp': next = (index + buttons.length - 1) % buttons.length; break;
            case 'Home': next = 0; break;
            case 'End': next = buttons.length - 1; break;
            default: return;
        }
        event.preventDefault();
        buttons[next].focus();
        buttons[next].click();
    });
}
