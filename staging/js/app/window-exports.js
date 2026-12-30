// Functions called by name from data-click and other actions in the HTML.
// Modules do not create globals, so a new action must be added here
// (or assigned to window in its own module). Must load last.

import { showPage } from "../ui/navigation.js?build=bd037c5a621a";
import { toggleNotifPanel } from "../ui/notifications.js?build=bd037c5a621a";
import { deleteType, pickEmoji } from "../inventory/category-settings.js?build=bd037c5a621a";
import { showInventoryTab } from "../inventory/navigation.js?build=bd037c5a621a";
import {
  cancelEdit,
  editItem,
  setItemMode,
  updateProfitPreview,
} from "../inventory/item-form.js?build=bd037c5a621a";
import { saveItem } from "../inventory/save-item.js?build=bd037c5a621a";
import { onCodeInput, selectExistingItem } from "../inventory/code-lookup.js?build=bd037c5a621a";
import {
  clearInventorySearch,
  onInventorySearch,
} from "../inventory/stock-filters.js?build=bd037c5a621a";
import { closeStockMonitor } from "../inventory/stock-monitor.js?build=bd037c5a621a";
import {
  closeSheet,
  confirmRestock,
  countItemStock,
  deleteItem,
  openSellFromSheet,
  openSheet,
  toggleRestock,
  triggerSheetPhotoUpload,
} from "../inventory/item-detail.js?build=bd037c5a621a";
import {
  removeAddPhoto,
  triggerAddPhotoUpload,
} from "../inventory/item-photo.js?build=bd037c5a621a";
import {
  toggleAllWishlistSelection,
  updateWishlistSelection,
} from "../wishlist/selection.js?build=bd037c5a621a";
import { deleteWishlistItem, saveWishlistItem } from "../wishlist/form.js?build=bd037c5a621a";
import { restockFromMonitor } from "../wishlist/restock.js?build=bd037c5a621a";
import {
  beginPurchaseListPurchase,
  markPurchaseListItemStocked,
  returnPurchaseListItem,
} from "../wishlist/purchase-list.js?build=bd037c5a621a";
import {
  addWishlistSupplier,
  removeWishlistSupplier,
  selectWishlistUnit,
} from "../wishlist/suppliers.js?build=bd037c5a621a";
import { voidSale } from "../sales/void-sale.js?build=bd037c5a621a";
import { openSellModal } from "../sales/sell-modal.js?build=bd037c5a621a";
import { showBusinessLedgerCardInfo } from "../finance/ledger-cards.js?build=bd037c5a621a";
import {
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  getBusinessLedgerSnapshot,
} from "../finance/ledger-page.js?build=bd037c5a621a";
import {
  openBusinessLedgerForm,
  previewBusinessLedgerStockValue,
  updateBusinessLedgerForm,
} from "../finance/ledger-form.js?build=bd037c5a621a";
import {
  reverseBusinessLedgerEntry,
  saveBusinessLedgerEntry,
} from "../finance/ledger-entries.js?build=bd037c5a621a";
import { dashSetPeriod } from "../reports/dashboard.js?build=bd037c5a621a";
import { confirmCloseDay } from "../day/business-day.js?build=bd037c5a621a";
import { closePastSessionSheet } from "../day/past-sessions.js?build=bd037c5a621a";
import { setFirebaseEnvironment } from "../sync/environment.js?build=bd037c5a621a";
import { forcePushToFirebase } from "../sync/push.js?build=bd037c5a621a";
import { pullFromFirebase } from "../sync/pull.js?build=bd037c5a621a";
import {
  setAllProductionItemsUntracked,
} from "../sync/production-tools.js?build=bd037c5a621a";
import { runSyncDebug } from "../sync/debug.js?build=bd037c5a621a";
import { attemptLogin, confirmLogout } from "../auth/session.js?build=bd037c5a621a";
import {
  closeProfileSheet,
  closeUserMenu,
  showUserProfile,
  toggleUserMenu,
} from "../auth/user-menu.js?build=bd037c5a621a";
import { dismissInstall, triggerInstall } from "../pwa/install.js?build=bd037c5a621a";
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissAppUpdate,
  installAppUpdate,
} from "../pwa/updates.js?build=bd037c5a621a";

Object.assign(window, {
  addWishlistSupplier,
  applyAppUpdate,
  attemptLogin,
  beginPurchaseListPurchase,
  cancelEdit,
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  checkForAppUpdate,
  clearInventorySearch,
  closePastSessionSheet,
  closeProfileSheet,
  closeSheet,
  closeStockMonitor,
  closeUserMenu,
  confirmCloseDay,
  confirmLogout,
  confirmRestock,
  countItemStock,
  dashSetPeriod,
  deleteItem,
  deleteType,
  deleteWishlistItem,
  dismissAppUpdate,
  dismissInstall,
  editItem,
  forcePushToFirebase,
  getBusinessLedgerSnapshot,
  installAppUpdate,
  markPurchaseListItemStocked,
  onCodeInput,
  onInventorySearch,
  openBusinessLedgerForm,
  openSellFromSheet,
  openSellModal,
  openSheet,
  pickEmoji,
  previewBusinessLedgerStockValue,
  pullFromFirebase,
  removeAddPhoto,
  removeWishlistSupplier,
  restockFromMonitor,
  returnPurchaseListItem,
  reverseBusinessLedgerEntry,
  runSyncDebug,
  saveBusinessLedgerEntry,
  saveItem,
  saveWishlistItem,
  selectExistingItem,
  selectWishlistUnit,
  setAllProductionItemsUntracked,
  setFirebaseEnvironment,
  setItemMode,
  showBusinessLedgerCardInfo,
  showInventoryTab,
  showPage,
  showUserProfile,
  toggleAllWishlistSelection,
  toggleNotifPanel,
  toggleRestock,
  toggleUserMenu,
  triggerAddPhotoUpload,
  triggerInstall,
  triggerSheetPhotoUpload,
  updateBusinessLedgerForm,
  updateProfitPreview,
  updateWishlistSelection,
  voidSale,
});
