tailwind.config = {
      theme: {
        extend: {
          colors: {
            navy: {
              900: '#10243E',
              800: '#1E3A5F',
              700: '#274B7A',
              100: '#EBF2FA',
              50: '#F5F8FC'
            }
          },
          fontFamily: {
            sans: ['Inter', 'sans-serif'],
            mono: ['JetBrains Mono', 'monospace']
          }
        }
      }
    }
  

    const STORAGE_KEY = 'ets_top_five_pos_v1';
    const API_BASE = (window.ETS_API_BASE_URL || '').replace(/\/$/, '');

    function apiUrl(path) {
      return API_BASE + path;
    }

    // -----------------------------------------------------------------------
    // 1. INITIAL DEMO DATA (Exact items & Facture N° 69580 from user receipt)
    // -----------------------------------------------------------------------
    function getDefaultData() {
      return {
        products: [],
        factures: [],
        restocks: []
      };
    }

    let appState = loadState();
    let posCart = [];

    function loadState() {
      const def = getDefaultData();
      saveState(def);
      return def;
    }

    function saveState(stateToSave = appState) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stateToSave));
      } catch (e) {
        console.error('Erreur sauvegarde localStorage:', e);
      }
    }

    // -----------------------------------------------------------------------
    // 2. STOCK COMPUTATION ENGINE (Excel Formula Equivalent)
    // Current Stock = Initial Stock + Stock In (+) - Sold Qty (-)
    // -----------------------------------------------------------------------
    function getProductMetrics(product) {
      const stockIn = appState.restocks
        .filter(r => r.ref === product.ref)
        .reduce((sum, r) => sum + Number(r.qty), 0);

      const soldQty = appState.factures
        .flatMap(f => f.items)
        .filter(item => item.ref === product.ref)
        .reduce((sum, item) => sum + Number(item.qty), 0);

      // Round to 2 decimals to prevent floating-point issues with 0.5 quantities
      const currentStock = Math.round((Number(product.initialStock) + stockIn - soldQty) * 100) / 100;
      const stockValue = Math.round(currentStock * Number(product.price));

      let status = 'IN_STOCK';
      if (currentStock <= 0) {
        status = 'OUT';
      } else if (currentStock <= Number(product.reorderLevel)) {
        status = 'LOW';
      }

      return { stockIn, soldQty, currentStock, stockValue, status };
    }

    function formatFCFA(amount) {
      return Number(amount || 0).toLocaleString('fr-FR') + ' FCFA';
    }

    function formatQty(qty) {
      const num = Number(qty || 0);
      return Number.isInteger(num) ? num.toString() : num.toFixed(2);
    }

    function getNextFactureNumber() {
      const nums = appState.factures
        .map(f => parseInt(String(f.factureNum).replace(/\D/g, ''), 10))
        .filter(n => !isNaN(n));
      const maxNum = nums.length ? Math.max(...nums) : 69580;
      return String(maxNum + 1);
    }

    // -----------------------------------------------------------------------
    // 3. UI NOTIFICATIONS & CONFIRMATION DIALOGS (No alert/confirm)
    // -----------------------------------------------------------------------
    function showToast(message, type = 'success') {
      const container = document.getElementById('toast-container');
      const toast = document.createElement('div');
      const styles = {
        success: 'bg-emerald-700 text-white border-emerald-600',
        error: 'bg-red-700 text-white border-red-600',
        warning: 'bg-amber-600 text-white border-amber-500',
        info: 'bg-navy-800 text-white border-navy-700'
      };
      const icons = {
        success: 'fa-circle-check',
        error: 'fa-circle-exclamation',
        warning: 'fa-triangle-exclamation',
        info: 'fa-circle-info'
      };

      toast.className = `pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border text-xs sm:text-sm font-semibold transition-all duration-300 ${styles[type] || styles.info}`;
      toast.innerHTML = `
        <i class="fa-solid ${icons[type] || icons.info} text-base shrink-0"></i>
        <span class="flex-1">${message}</span>
      `;
      container.appendChild(toast);

      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-6px)';
        setTimeout(() => toast.remove(), 300);
      }, 3600);
    }

    function showConfirmDialog(title, message, onConfirm) {
      const modal = document.getElementById('confirm-modal');
      document.getElementById('confirm-title').textContent = title;
      document.getElementById('confirm-message').textContent = message;
      modal.classList.remove('hidden');
      modal.classList.add('flex');

      const cancelBtn = document.getElementById('confirm-cancel-btn');
      const okBtn = document.getElementById('confirm-ok-btn');

      const cleanup = () => {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      };

      cancelBtn.onclick = cleanup;
      okBtn.onclick = () => {
        cleanup();
        onConfirm();
      };
    }

    function promptResetDemo() {
      showConfirmDialog(
        'Réinitialiser les données démo ?',
        'Toutes les nouvelles factures, modifications de prix et réapprovisionnements enregistrés dans ce navigateur seront remplacés par les données initiales ETS PerahGroup (Facture N° 69580).',
        () => {
          localStorage.removeItem(STORAGE_KEY);
          appState = loadState();
          posCart = [];
          initFormDefaults();
          refreshAllUI();
          showToast('Données réinitialisées avec succès.', 'info');
        }
      );
    }

    // -----------------------------------------------------------------------
    // 4. NAVIGATION TABS
    // -----------------------------------------------------------------------
    function switchTab(tabName) {
      document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.add('hidden'));
      document.getElementById(`tab-${tabName}`).classList.remove('hidden');

      document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.remove('bg-navy-800', 'text-white', 'shadow-xs');
        btn.classList.add('text-slate-600', 'hover:bg-slate-100');
      });

      const activeBtn = document.getElementById(`tab-btn-${tabName}`);
      activeBtn.classList.add('bg-navy-800', 'text-white', 'shadow-xs');
      activeBtn.classList.remove('text-slate-600', 'hover:bg-slate-100');
    }

    // -----------------------------------------------------------------------
    // 5. KPI & MASTER REFRESH
    // -----------------------------------------------------------------------
    function updateKPIs() {
      let totalStockValue = 0;
      let alertCount = 0;

      appState.products.forEach(p => {
        const m = getProductMetrics(p);
        totalStockValue += m.stockValue;
        if (m.status === 'LOW' || m.status === 'OUT') {
          alertCount++;
        }
      });

      const totalSalesRevenue = appState.factures.reduce((sum, f) => {
        const fTotal = f.items.reduce((s, it) => s + (Number(it.qty) * Number(it.price)), 0);
        return sum + fTotal;
      }, 0);

      const totalRestockCost = appState.restocks.reduce((sum, r) => {
        return sum + (Number(r.qty) * Number(r.unitCost));
      }, 0);

      document.getElementById('kpi-skus').textContent = appState.products.length;
      document.getElementById('kpi-stock-value').textContent = formatFCFA(totalStockValue);
      document.getElementById('kpi-sales-total').textContent = formatFCFA(totalSalesRevenue);
      document.getElementById('kpi-sales-count').textContent = `${appState.factures.length} facture(s) enregistrée(s)`;
      document.getElementById('kpi-restock-total').textContent = formatFCFA(totalRestockCost);
      document.getElementById('kpi-restock-count').textContent = `${appState.restocks.length} entrée(s) enregistrée(s)`;
      document.getElementById('kpi-alerts').textContent = alertCount;
    }

    function refreshAllUI() {
      updateKPIs();
      populatePosProductSelect();
      renderPosCart();
      renderStockTable();
      populateRestockProductSelect();
      renderRestockHistory();
      renderFactureHistory();
    }

    function initFormDefaults() {
      const today = new Date().toISOString().split('T')[0];
      document.getElementById('pos-date').value = today;
      document.getElementById('restock-date').value = today;
      document.getElementById('pos-facture-num').value = getNextFactureNumber();
    }

    // -----------------------------------------------------------------------
    // 6. TAB 1: POINT OF SALE (POS) LOGIC
    // -----------------------------------------------------------------------
    function populatePosProductSelect() {
      const filter = (document.getElementById('pos-product-filter').value || '').toLowerCase().trim();
      const select = document.getElementById('pos-product-select');
      const currentVal = select.value;

      const filtered = appState.products.filter(p =>
        p.name.toLowerCase().includes(filter) || p.ref.toLowerCase().includes(filter)
      );

      select.innerHTML = '';
      if (filtered.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Aucun article trouvé...';
        select.appendChild(opt);
        updatePosSelectedInfo();
        return;
      }

      filtered.forEach(p => {
        const m = getProductMetrics(p);
        // Subtract any quantity already sitting in current POS cart
        const inCartQty = posCart
          .filter(c => c.ref === p.ref)
          .reduce((s, c) => s + Number(c.qty), 0);
        const remaining = Math.round((m.currentStock - inCartQty) * 100) / 100;

        const opt = document.createElement('option');
        opt.value = p.ref;
        opt.textContent = `[${p.ref}] ${p.name} — Dispo: ${formatQty(remaining)} ${p.cond} (${Number(p.price).toLocaleString('fr-FR')} F)`;
        select.appendChild(opt);
      });

      if (filtered.some(p => p.ref === currentVal)) {
        select.value = currentVal;
      }
      updatePosSelectedInfo();
    }

    function updatePosSelectedInfo() {
      const ref = document.getElementById('pos-product-select').value;
      const product = appState.products.find(p => p.ref === ref);
      if (!product) {
        document.getElementById('pos-info-stock').textContent = '0';
        document.getElementById('pos-info-price').textContent = '0 FCFA';
        document.getElementById('pos-custom-price').value = '';
        return;
      }

      const m = getProductMetrics(product);
      const inCartQty = posCart
        .filter(c => c.ref === product.ref)
        .reduce((s, c) => s + Number(c.qty), 0);
      const remaining = Math.round((m.currentStock - inCartQty) * 100) / 100;

      const stockEl = document.getElementById('pos-info-stock');
      stockEl.textContent = `${formatQty(remaining)} ${product.cond}`;
      stockEl.className = remaining <= 0 ? 'text-red-600 font-mono text-sm font-bold' : 'text-navy-800 font-mono text-sm font-bold';

      document.getElementById('pos-info-price').textContent = formatFCFA(product.price);
      document.getElementById('pos-custom-price').value = product.price;
    }

    function addPosLineItem() {
      const ref = document.getElementById('pos-product-select').value;
      const qty = parseFloat(document.getElementById('pos-qty').value);
      const customPrice = parseFloat(document.getElementById('pos-custom-price').value);

      const product = appState.products.find(p => p.ref === ref);
      if (!product) {
        showToast('Veuillez sélectionner un article valide.', 'error');
        return;
      }
      if (isNaN(qty) || qty <= 0) {
        showToast('La quantité doit être supérieure à 0.', 'error');
        return;
      }
      if (isNaN(customPrice) || customPrice < 0) {
        showToast('Veuillez saisir un prix unitaire valide.', 'error');
        return;
      }

      const m = getProductMetrics(product);
      const alreadyInCart = posCart
        .filter(c => c.ref === product.ref)
        .reduce((s, c) => s + Number(c.qty), 0);
      const available = Math.round((m.currentStock - alreadyInCart) * 100) / 100;

      // Prevent overselling beyond available stock
      if (qty > available) {
        showToast(
          `Stock insuffisant pour ${product.name} ! Disponible : ${formatQty(available)} ${product.cond} (Demandé : ${formatQty(qty)}).`,
          'error'
        );
        return;
      }

      // Merge line if same product and same unit price
      const existingLine = posCart.find(c => c.ref === product.ref && Number(c.price) === customPrice);
      if (existingLine) {
        existingLine.qty = Math.round((existingLine.qty + qty) * 100) / 100;
      } else {
        posCart.push({
          ref: product.ref,
          name: product.name,
          qty: qty,
          price: customPrice,
          cond: product.cond
        });
      }

      document.getElementById('pos-qty').value = '1';
      renderPosCart();
      populatePosProductSelect();
      showToast(`${formatQty(qty)} ${product.cond} de ${product.name} ajouté(s).`, 'success');
    }

    function removePosCartItem(index) {
      posCart.splice(index, 1);
      renderPosCart();
      populatePosProductSelect();
    }

    function clearPosCart() {
      if (posCart.length === 0) return;
      posCart = [];
      renderPosCart();
      populatePosProductSelect();
      showToast('Panier de facture vidé.', 'info');
    }

    function renderPosCart() {
      const tbody = document.getElementById('pos-cart-tbody');
      if (posCart.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="py-10 px-4 text-center text-slate-400">
              <i class="fa-solid fa-basket-shopping text-2xl mb-2 block text-slate-300"></i>
              Aucun article ajouté. Sélectionnez un produit à gauche pour démarrer la facture.
            </td>
          </tr>
        `;
        document.getElementById('pos-item-count').textContent = '0';
        document.getElementById('pos-grand-total').textContent = '0 FCFA';
        return;
      }

      let grandTotal = 0;
      tbody.innerHTML = posCart.map((item, idx) => {
        const lineTotal = Math.round(item.qty * item.price);
        grandTotal += lineTotal;
        return `
          <tr class="hover:bg-slate-50">
            <td class="py-2.5 px-3 font-mono text-xs font-semibold text-slate-600">${item.ref}</td>
            <td class="py-2.5 px-3 font-semibold text-slate-900">${item.name}</td>
            <td class="py-2.5 px-3 text-right font-mono font-bold text-navy-800">${formatQty(item.qty)}</td>
            <td class="py-2.5 px-3 text-right font-mono text-slate-700">${Number(item.price).toLocaleString('fr-FR')}</td>
            <td class="py-2.5 px-3 text-center">
              <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-bold">${item.cond}</span>
            </td>
            <td class="py-2.5 px-3 text-right font-mono font-bold text-slate-900">${lineTotal.toLocaleString('fr-FR')}</td>
            <td class="py-2.5 px-2 text-center">
              <button onclick="removePosCartItem(${idx})" class="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 transition" title="Supprimer la ligne">
                <i class="fa-solid fa-xmark"></i>
              </button>
            </td>
          </tr>
        `;
      }).join('');

      document.getElementById('pos-item-count').textContent = posCart.length;
      document.getElementById('pos-grand-total').textContent = formatFCFA(grandTotal);
    }

    async function validateAndSaveFacture() {
      const factureNum = (document.getElementById('pos-facture-num').value || '').trim();
      const date = document.getElementById('pos-date').value;
      const vendeur = (document.getElementById('pos-vendeur').value || 'ANGELA').trim().toUpperCase();
      const caissier = (document.getElementById('pos-caissier').value || 'MB').trim().toUpperCase();

      if (!factureNum) {
        showToast('Veuillez renseigner le N° de Facture.', 'error');
        return;
      }
      if (appState.factures.some(f => f.factureNum === factureNum)) {
        showToast(`La Facture N° ${factureNum} existe déjà ! Veuillez utiliser un autre numéro.`, 'error');
        return;
      }
      if (posCart.length === 0) {
        showToast('Ajoutez au moins un article avant de valider la facture.', 'error');
        return;
      }

      // Final stock verification before committing
      for (const item of posCart) {
        const product = appState.products.find(p => p.ref === item.ref);
        const m = getProductMetrics(product);
        if (item.qty > m.currentStock) {
          showToast(`Stock insuffisant pour ${item.name} (Dispo: ${m.currentStock}).`, 'error');
          return;
        }
      }

      const newFacture = {
        factureNum,
        date,
        vendeur,
        caissier,
        items: JSON.parse(JSON.stringify(posCart))
      };

      // Save through the SQLite-backed transaction API.
      const saved = await saveInvoiceToServer(newFacture);
      if (!saved) return;

      // Reset POS form for next customer
      posCart = [];
      document.getElementById('pos-facture-num').value = getNextFactureNumber();

      refreshAllUI();
      showToast(`Facture N° ${factureNum} validée ! Stock déduit automatiquement.`, 'success');

      // Open printable receipt modal immediately
      openReceiptModal(factureNum);
    }

    // -----------------------------------------------------------------------
    // 7. TAB 2: STOCK MASTER TABLE & INLINE EDITING
    // -----------------------------------------------------------------------
    function renderStockTable() {
      const search = (document.getElementById('stock-search').value || '').toLowerCase().trim();
      const statusFilter = document.getElementById('stock-status-filter').value;
      const tbody = document.getElementById('stock-master-tbody');

      const rows = appState.products
        .map(p => ({ product: p, metrics: getProductMetrics(p) }))
        .filter(({ product, metrics }) => {
          const matchesText = product.name.toLowerCase().includes(search) || product.ref.toLowerCase().includes(search);
          const matchesStatus = statusFilter === 'ALL' || metrics.status === statusFilter;
          return matchesText && matchesStatus;
        });

      if (rows.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="11" class="py-10 text-center text-slate-400">
              Aucun produit ne correspond à votre recherche.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = rows.map(({ product, metrics }) => {
        let badge = `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">EN STOCK</span>`;
        let rowBg = 'hover:bg-slate-50';
        if (metrics.status === 'LOW') {
          badge = `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">À COMMANDER</span>`;
          rowBg = 'bg-amber-50/30 hover:bg-amber-50/70';
        } else if (metrics.status === 'OUT') {
          badge = `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-100 text-red-800">RUPTURE</span>`;
          rowBg = 'bg-red-50/40 hover:bg-red-50/70';
        }

        return `
          <tr class="${rowBg} transition">
            <td class="py-2.5 px-3 font-mono text-xs font-bold text-navy-800">${product.ref}</td>
            <td class="py-2.5 px-3 font-semibold text-slate-900">${product.name}</td>
            <td class="py-2.5 px-3 text-center">
              <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-bold">${product.cond}</span>
            </td>
            <td class="py-2.5 px-3 text-right">
              <input type="number" min="0" step="50" value="${product.price}"
                onchange="updateProductField('${product.ref}', 'price', this.value)"
                class="w-24 text-right px-2 py-1 rounded-lg border border-transparent hover:border-slate-300 focus:border-navy-800 focus:bg-white bg-transparent font-mono font-semibold text-slate-800 focus:outline-none"
                title="Cliquer pour modifier le PU" />
            </td>
            <td class="py-2.5 px-3 text-right font-mono text-slate-500">${formatQty(product.initialStock)}</td>
            <td class="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">+${formatQty(metrics.stockIn)}</td>
            <td class="py-2.5 px-3 text-right font-mono font-semibold text-amber-700">-${formatQty(metrics.soldQty)}</td>
            <td class="py-2.5 px-3 text-right font-mono font-extrabold text-sm ${metrics.currentStock <= 0 ? 'text-red-600' : 'text-navy-900'} bg-slate-100/70">
              ${formatQty(metrics.currentStock)}
            </td>
            <td class="py-2.5 px-3 text-right">
              <input type="number" min="0" step="1" value="${product.reorderLevel}"
                onchange="updateProductField('${product.ref}', 'reorderLevel', this.value)"
                class="w-16 text-right px-2 py-1 rounded-lg border border-transparent hover:border-slate-300 focus:border-navy-800 focus:bg-white bg-transparent font-mono text-slate-600 focus:outline-none"
                title="Cliquer pour modifier le seuil d'alerte" />
            </td>
            <td class="py-2.5 px-3 text-center">${badge}</td>
            <td class="py-2.5 px-3 text-right font-mono font-bold text-slate-800">${metrics.stockValue.toLocaleString('fr-FR')}</td>
          </tr>
        `;
      }).join('');
    }

    function updateProductField(ref, field, newValue) {
      if (!requireAdmin()) {
        renderStockTable();
        return;
      }
      const val = parseFloat(newValue);
      if (isNaN(val) || val < 0) {
        showToast('Valeur invalide.', 'error');
        renderStockTable();
        return;
      }
      updateProductFieldToServer(ref, field, val);
    }

    async function submitNewProductForm(e) {
      e.preventDefault();
      if (!requireAdmin()) return;
      const payload = {
        ref: document.getElementById('np-ref').value.trim().toUpperCase(),
        cond: document.getElementById('np-cond').value,
        name: document.getElementById('np-name').value.trim().toUpperCase(),
        price: parseFloat(document.getElementById('np-price').value),
        initialStock: parseFloat(document.getElementById('np-stock').value),
        reorderLevel: parseFloat(document.getElementById('np-reorder').value)
      };
      const saved = await saveProductToServer(payload);
      if (saved) {
        e.target.reset();
        toggleNewProductModal(false);
        showToast(`Nouveau produit "${payload.name}" ajouté.`, 'success');
      }
    }

    async function submitRestockForm(e) {
      e.preventDefault();
      if (!requireAdmin()) return;
      const payload = {
        date: document.getElementById('restock-date').value,
        supplier: document.getElementById('restock-supplier').value,
        ref: document.getElementById('restock-product-select').value,
        qty: parseFloat(document.getElementById('restock-qty').value),
        unitCost: parseFloat(document.getElementById('restock-unit-cost').value),
        notes: document.getElementById('restock-notes').value
      };
      const saved = await saveRestockToServer(payload);
      if (saved) {
        document.getElementById('restock-qty').value = '10';
        document.getElementById('restock-unit-cost').value = '';
        document.getElementById('restock-notes').value = '';
        showToast('Entrée de stock enregistrée.', 'success');
      }
    }

    // -----------------------------------------------------------------------
    // 8. ADD NEW PRODUCT MODAL
    // -----------------------------------------------------------------------
    function toggleNewProductModal(show) {
      if (show && !requireAdmin()) return;
      const modal = document.getElementById('new-product-modal');
      if (show) {
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      } else {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      }
    }

    // -----------------------------------------------------------------------
    // 9. TAB 3: STOCK IN / RESTOCK (ACHATS)
    // -----------------------------------------------------------------------
    function populateRestockProductSelect() {
      const select = document.getElementById('restock-product-select');
      if (!select) return;
      const currentVal = select.value;
      select.innerHTML = appState.products.map(p => {
        const m = getProductMetrics(p);
        return '<option value="' + p.ref + '">[' + p.ref + '] ' + p.name + ' (Stock actuel: ' + formatQty(m.currentStock) + ' ' + p.cond + ')</option>';
      }).join('');
      if (appState.products.some(p => p.ref === currentVal)) {
        select.value = currentVal;
      }
    }

    // -----------------------------------------------------------------------
    // 10. TAB 4: FACTURE HISTORY & AUTHENTIC PRINTABLE RECEIPT
    // -----------------------------------------------------------------------
    function renderFactureHistory() {
      const search = (document.getElementById('facture-search').value || '').toLowerCase().trim();
      const tbody = document.getElementById('facture-history-tbody');

      const filtered = appState.factures.filter(f =>
        f.factureNum.toLowerCase().includes(search)
      );

      if (filtered.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6" class="py-8 text-center text-slate-400">Aucune facture trouvée.</td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = filtered.map(f => {
        const totalTTC = f.items.reduce((s, it) => s + Math.round(Number(it.qty) * Number(it.price)), 0);
        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-3 px-4 font-mono font-extrabold text-navy-800">N° ${f.factureNum}</td>
            <td class="py-3 px-4 font-mono text-xs text-slate-600">${f.date}</td>
            <td class="py-3 px-4 text-xs text-slate-600">${f.vendeur} / ${f.caissier}</td>
            <td class="py-3 px-4 text-center">
              <span class="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">${f.items.length}</span>
            </td>
            <td class="py-3 px-4 text-right font-mono font-extrabold text-emerald-700">${formatFCFA(totalTTC)}</td>
            <td class="py-3 px-4 text-center">
              <button onclick="openReceiptModal('${f.factureNum}')" class="px-3 py-1.5 rounded-lg bg-navy-800 hover:bg-navy-900 text-white text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                <i class="fa-solid fa-eye"></i>
                <span>Voir / Imprimer</span>
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }

    function openReceiptModal(factureNum) {
      const facture = appState.factures.find(f => f.factureNum === factureNum);
      if (!facture) return;

      const totalTTC = facture.items.reduce((s, it) => s + Math.round(Number(it.qty) * Number(it.price)), 0);
      const formattedDate = facture.date.split('-').reverse().join('/');

      const linesHTML = facture.items.map(item => {
        const lineTotal = Math.round(Number(item.qty) * Number(item.price));
        return `
          <tr class="border-b border-slate-300 text-xs sm:text-sm">
            <td class="py-2 px-2 font-mono font-semibold text-slate-700 border-r border-slate-300">${item.ref}</td>
            <td class="py-2 px-2.5 font-bold text-slate-900 border-r border-slate-300">${item.name}</td>
            <td class="py-2 px-2 text-right font-mono font-bold border-r border-slate-300">${Number(item.qty).toFixed(2)}</td>
            <td class="py-2 px-2 text-right font-mono border-r border-slate-300">${Number(item.price).toLocaleString('fr-FR')}</td>
            <td class="py-2 px-2 text-center font-semibold border-r border-slate-300">${item.cond}</td>
            <td class="py-2 px-2.5 text-right font-mono font-bold text-slate-900">${lineTotal.toLocaleString('fr-FR')}</td>
          </tr>
        `;
      }).join('');

      document.getElementById('receipt-printable-body').innerHTML = `
        <!-- Paper Invoice Header matching ETS PerahGroup physical layout -->
        <div class="border-2 border-slate-800 p-4 sm:p-6 relative">
          <div class="grid grid-cols-1 sm:grid-cols-12 gap-4 pb-4 border-b-2 border-slate-800">
            <!-- Company Box -->
            <div class="sm:col-span-6 border border-slate-400 p-3 rounded-lg bg-slate-50/60">
              <h2 class="text-xl font-black tracking-tight text-navy-900">ETS PerahGroup</h2>
              <p class="text-xs font-bold uppercase text-slate-700">Demi-Gros et Détail</p>
              <p class="text-xs text-slate-600 mt-1">Marché Central — Yaoundé, Cameroun</p>
              <p class="text-[11px] font-mono text-slate-500 mt-0.5">B.P. Yaoundé • Commerce Général</p>
            </div>

            <!-- Facture & Client Info -->
            <div class="sm:col-span-6 flex flex-col justify-between space-y-2">
              <div class="flex items-center justify-between border border-slate-400 px-3 py-2 rounded-lg">
                <div>
                  <span class="text-[11px] uppercase font-bold text-slate-500 block">Facture N°</span>
                  <span class="text-lg font-mono font-black text-navy-900">${facture.factureNum}</span>
                </div>
                <div class="text-right">
                  <span class="text-[11px] uppercase font-bold text-slate-500 block">Date</span>
                  <span class="text-sm font-mono font-bold text-slate-800">${formattedDate}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Vendeur & Caissier Sub-bar -->
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 py-2.5 px-3 bg-slate-100 border-b border-slate-400 text-xs">
            <div><span class="text-slate-500 font-semibold">Vendeur :</span> <strong class="font-mono text-slate-900">${facture.vendeur}</strong></div>
            <div><span class="text-slate-500 font-semibold">Caissier :</span> <strong class="font-mono text-slate-900">${facture.caissier}</strong></div>
            <div class="col-span-2 sm:col-span-1 sm:text-right"><span class="text-slate-500 font-semibold">Type :</span> <strong>BOUTIQUE / COMPTANT</strong></div>
          </div>

          <!-- Line Items Table -->
          <div class="overflow-x-auto mt-3 border border-slate-800">
            <table class="w-full text-left border-collapse">
              <thead>
                <tr class="bg-slate-200 border-b-2 border-slate-800 text-[11px] font-extrabold uppercase tracking-wider">
                  <th class="py-2 px-2 border-r border-slate-400">Référence</th>
                  <th class="py-2 px-2.5 border-r border-slate-400">Désignation</th>
                  <th class="py-2 px-2 text-right border-r border-slate-400">Qté</th>
                  <th class="py-2 px-2 text-right border-r border-slate-400">PU Consommateur</th>
                  <th class="py-2 px-2 text-center border-r border-slate-400">Cond.</th>
                  <th class="py-2 px-2.5 text-right">Montant TTC</th>
                </tr>
              </thead>
              <tbody>
                ${linesHTML}
              </tbody>
            </table>
          </div>

          <!-- Footer: LIVRÉ Stamp + Total TTC -->
          <div class="mt-5 flex flex-col sm:flex-row items-center justify-between gap-4 pt-3">
            <div class="livre-stamp px-4 py-2 rounded-md text-center select-none">
              <div class="text-xs font-extrabold uppercase">ETS PerahGroup</div>
              <div class="text-base font-black tracking-widest">LIVRÉ</div>
              <div class="text-[10px] font-semibold">Merci pour la Confiance</div>
            </div>

            <div class="w-full sm:w-auto border-2 border-slate-900 rounded-xl px-5 py-3 bg-slate-50 text-right">
              <span class="text-xs font-extrabold uppercase tracking-wider text-slate-600 block">Total TTC (FCFA)</span>
              <span class="text-2xl font-mono font-black text-navy-900">${totalTTC.toLocaleString('fr-FR')} FCFA</span>
            </div>
          </div>

          <div class="mt-5 pt-3 border-t border-dashed border-slate-400 text-[11px] text-slate-500 flex flex-col sm:flex-row justify-between gap-1">
            <span>Les marchandises vendues et livrées ne sont ni reprises ni échangées.</span>
            <span class="font-mono">Document généré par Système POS ETS PerahGroup</span>
          </div>
        </div>
      `;

      const modal = document.getElementById('receipt-modal');
      modal.classList.remove('hidden');
      modal.classList.add('block');
    }

    function closeReceiptModal() {
      const modal = document.getElementById('receipt-modal');
      modal.classList.add('hidden');
      modal.classList.remove('block');
    }

    // -----------------------------------------------------------------------
    // 11. CSV EXPORT FOR EXCEL COMPATIBILITY
    // -----------------------------------------------------------------------
    function exportStockCSV() {
      const headers = [
        'Reference',
        'Designation',
        'Conditionnement',
        'PU_Vente_FCFA',
        'Stock_Initial',
        'Entrees_Stock_Plus',
        'Quantite_Vendue_Moins',
        'Stock_Actuel',
        'Seuil_Alerte',
        'Statut',
        'Valeur_Stock_FCFA'
      ];

      const csvRows = [headers.join(';')];

      appState.products.forEach(p => {
        const m = getProductMetrics(p);
        const statusLabel = m.status === 'OUT' ? 'RUPTURE' : (m.status === 'LOW' ? 'A COMMANDER' : 'EN STOCK');
        const row = [
          p.ref,
          `"${p.name.replace(/"/g, '""')}"`,
          p.cond,
          p.price,
          p.initialStock,
          m.stockIn,
          m.soldQty,
          m.currentStock,
          p.reorderLevel,
          statusLabel,
          m.stockValue
        ];
        csvRows.push(row.join(';'));
      });

      // Add UTF-8 BOM so Excel opens French accents cleanly
      const csvContent = '\uFEFF' + csvRows.join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const today = new Date().toISOString().split('T')[0];

      link.setAttribute('href', url);
      link.setAttribute('download', `ETS_TOP_FIVE_Stock_Master_${today}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      showToast('Fichier CSV exporté pour Excel !', 'success');
    }

    // -----------------------------------------------------------------------
    // 12. BOOTSTRAP APPLICATION ON LOAD
    // -----------------------------------------------------------------------
    window.addEventListener('DOMContentLoaded', async () => {
      initFormDefaults();
      await loadServerState();
      refreshAllUI();
      setLanguage(localStorage.getItem('ets_language') || 'fr');
    });

    let adminToken = sessionStorage.getItem('ets_admin_token') || '';

    function openAdminLogin() {
      const modal = document.getElementById('admin-login-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      document.getElementById('admin-password').focus();
    }

    function closeAdminLogin() {
      const modal = document.getElementById('admin-login-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      document.getElementById('admin-password').value = '';
    }

    async function submitAdminLogin(event) {
      event.preventEvent && event.preventEvent();
      event.preventDefault();
      const password = document.getElementById('admin-password').value;
      try {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Login failed');
        adminToken = data.token;
        sessionStorage.setItem('ets_admin_token', adminToken);
        closeAdminLogin();
        document.getElementById('admin-login-btn').innerHTML = '<i class="fa-solid fa-user-shield"></i><span>Admin actif</span>';
        showToast('Administration déverrouillée.', 'success');
      } catch (error) {
        showToast(error.message, 'error');
      }
    }

    function requireAdmin() {
      if (!adminToken) {
        openAdminLogin();
        showToast('Connexion administrateur requise.', 'warning');
        return false;
      }
      return true;
    }

    async function loadServerState() {
      try {
        const headers = adminToken ? { Authorization: `Bearer ${adminToken}` } : {};
        const response = await fetch(apiUrl('/api/state'), { headers });
        if (!response.ok) return;
        appState = await response.json();
        refreshAllUI();
      } catch (_) {
        // The existing local interface remains available if the server is offline.
      }
    }

    async function saveProductToServer(payload) {
      if (!requireAdmin()) return false;
      try {
        const response = await fetch('/api/admin/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to add product');
        appState = data;
        refreshAllUI();
        return true;
      } catch (error) {
        showToast(error.message, 'error');
        return false;
      }
    }

    async function updateProductFieldToServer(ref, field, value) {
      if (!requireAdmin()) return;
      const payload = field === 'price' ? { price: value } :
        field === 'reorderLevel' ? { reorderLevel: value } :
        field === 'initialStock' ? { initialStock: value } : {};
      try {
        const response = await fetch(`/api/admin/products/${encodeURIComponent(ref)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to update product');
        appState = data;
        refreshAllUI();
      } catch (error) {
        showToast(error.message, 'error');
        renderStockTable();
      }
    }

    async function saveRestockToServer(payload) {
      if (!requireAdmin()) return false;
      try {
        const response = await fetch('/api/admin/restocks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to record restock');
        appState = data;
        refreshAllUI();
        return true;
      } catch (error) {
        showToast(error.message, 'error');
        return false;
      }
    }

    async function saveInvoiceToServer(payload) {
      try {
        const response = await fetch('/api/sales', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to save invoice');
        appState = data;
        refreshAllUI();
        return true;
      } catch (error) {
        showToast(error.message, 'error');
        return false;
      }
    }

    function setLanguage(language) {
      localStorage.setItem('ets_language', language);
      document.documentElement.lang = language;
      const isEnglish = language === 'en';
      document.getElementById('lang-fr').className = isEnglish
        ? 'px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-200 hover:bg-white/10 transition'
        : 'px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-navy-800 shadow-sm transition';
      document.getElementById('lang-en').className = isEnglish
        ? 'px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-navy-800 shadow-sm transition'
        : 'px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-200 hover:bg-white/10 transition';
      showToast(isEnglish ? 'Language changed to English.' : 'Langue changée en français.', 'info');
    }

    // =========================================================================
    // RESTOCK HISTORY RENDERER
    // =========================================================================
    function renderRestockHistory() {
      const tbody = document.getElementById('restock-history-tbody');
      if (!tbody) return;
      if (!appState.restocks.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="py-8 text-center text-slate-400">Aucun arrivage enregistré pour le moment.</td></tr>';
        return;
      }
      tbody.innerHTML = appState.restocks.map(r => {
        const total = Math.round(Number(r.qty) * Number(r.unitCost));
        return '<tr><td class="py-2.5 px-3">' + r.date + '</td><td class="py-2.5 px-3">' + r.supplier + '</td><td class="py-2.5 px-3">' + r.name + '</td><td class="py-2.5 px-3 text-right">+' + formatQty(r.qty) + '</td><td class="py-2.5 px-3 text-right">' + Number(r.unitCost).toLocaleString('fr-FR') + '</td><td class="py-2.5 px-3 text-right">' + total.toLocaleString('fr-FR') + ' F</td></tr>';
      }).join('');
    }

