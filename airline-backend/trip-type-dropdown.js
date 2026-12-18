(() => {
  const OPTIONS = [
    { value: 'round-trip', label: 'Round trip', displayText: 'Return' },
    { value: 'one-way', label: 'One way', displayText: 'One way' },
  ];

  const container = document.querySelector('.itinerary-fields__trip-type .select');
  if (!container) return;

  const trigger = container.querySelector('.select__trigger');
  const labelEl = container.querySelector('.select__labels .label');
  const dropdown = container.querySelector('.select__dropdown');
  const list = dropdown?.querySelector('ul');
  const form = document.querySelector('.booking-widget__controls form');

  let hiddenInput = form?.querySelector('input[name="tripType"]');
  if (form && !hiddenInput) {
    hiddenInput = document.createElement('input');
    hiddenInput.type = 'hidden';
    hiddenInput.name = 'tripType';
    hiddenInput.value = 'round-trip';
    form.prepend(hiddenInput);
  }

  let selectedValue = hiddenInput?.value || 'round-trip';

  function renderOptions() {
    if (!list) return;
    list.innerHTML = '';

    for (const opt of OPTIONS) {
      const isSelected = opt.value === selectedValue;
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button button--iconright select__dropdown-option';
      btn.setAttribute('aria-selected', String(isSelected));
      btn.textContent = opt.label;

      if (isSelected) {
        const check = document.createElement('i');
        check.className = 'icon icon-check icon-color--red icon--xs';
        check.setAttribute('aria-hidden', 'true');
        btn.appendChild(check);
      }

      btn.addEventListener('click', () => {
        selectedValue = opt.value;
        if (hiddenInput) hiddenInput.value = opt.value;
        if (labelEl) labelEl.textContent = opt.displayText;
        dropdown.classList.add('sf-hidden');
        trigger?.setAttribute('aria-expanded', 'false');
        renderOptions();
        document.dispatchEvent(
          new CustomEvent('tripTypeChange', { detail: { tripType: opt.value } })
        );
      });

      li.appendChild(btn);
      list.appendChild(li);
    }
  }

  trigger?.addEventListener('click', () => {
    const isHidden = dropdown?.classList.toggle('sf-hidden');
    trigger.setAttribute('aria-expanded', String(!isHidden));
  });

  renderOptions();
})();
