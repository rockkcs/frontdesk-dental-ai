// Turns a phone number as written in the clinic data ("040 5550 0123", "+971 50 000 0123")
// into a tap-to-call link and a WhatsApp link. Used by the chat and staff pages.
(function () {
  function digits(n) { return String(n || '').replace(/\D/g, ''); }

  // International form without "+", e.g. 919800000123 or 971500000123.
  function intl(number, region) {
    var raw = String(number || '').trim();
    var d = digits(raw);
    if (!d) return '';
    if (/^\+/.test(raw)) return d;
    if (d.indexOf('00') === 0) return d.slice(2);
    if (region === 'dubai') {
      if (d.indexOf('971') === 0) return d;
      return '971' + d.replace(/^0/, '');
    }
    if (d.length === 12 && d.indexOf('91') === 0) return d;
    return '91' + d.replace(/^0/, '');
  }

  window.FDPhone = {
    tel: function (number, region) { var i = intl(number, region); return i ? 'tel:+' + i : ''; },
    wa: function (number, region) { var i = intl(number, region); return i ? 'https://wa.me/' + i : ''; }
  };
})();
