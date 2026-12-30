// Functions called by name from data-click and other actions in the HTML.
// Modules do not create globals, so a new action must be added here
// (or assigned to window in its own module). Must load last.

import { showPage } from "../ui/navigation.js?build=39bb78c9011d";
import { toggleNotifPanel } from "../ui/notifications.js?build=39bb78c9011d";
import { deleteType, pickEmoji } from "../inventory/category-settings.js?build=39bb78c9011d";
import { showInventoryTab } from "../inventory/navigation.js?build=39bb78c9011d";
import {
  cancelEdit,
  editItem,
  setItemMode,
  updateProfitPreview,
} from "../inventory/item-form.js?build=39bb78c9011d";
import { saveItem } from "../inventory/save-item.js?build=39bb78c9011d";
import { onCodeInput, selectExistingItem } from "../inventory/code-lookup.js?build=39bb78c9011d";
import {
  clearInventorySearch,
  onInventorySearch,
} from "../inventory/stock-filters.js?build=39bb78c9011d";
import { closeStockMonitor } from "../inventory/stock-monitor.js?build=39bb78c9011d";
import {
  closeSheet,
  confirmRestock,
  countItemStock,
  deleteItem,
  openSellFromSheet,
  openSheet,
  toggleRestock,
  triggerSheetPhotoUpload,
} from "../inventory/item-detail.js?build=39bb78c9011d";
import {
  removeAddPhoto,
  triggerAddPhotoUpload,
} from "../inventory/item-photo.js?build=39bb78c9011d";
import {
  toggleAllWishlistSelection,
  updateWishlistSelection,
} from "../wishlist/selection.js?build=39bb78c9011d";
import { deleteWishlistItem, saveWishlistItem } from "../wishlist/form.js?build=39bb78c9011d";
import { restockFromMonitor } from "../wishlist/restock.js?build=39bb78c9011d";
import {
  beginPurchaseListPurchase,
  markPurchaseListItemStocked,
  returnPurchaseListItem,
} from "../wishlist/purchase-list.js?build=39bb78c9011d";
import {
  addWishlistSupplier,
  removeWishlistSupplier,
  selectWishlistUnit,
} from "../wishlist/suppliers.js?build=39bb78c9011d";
import { voidSale } from "../sales/void-sale.js?build=39bb78c9011d";
import { openSellModal } from "../sales/sell-modal.js?build=39bb78c9011d";
import { showBusinessLedgerCardInfo } from "../finance/ledger-cards.js?build=39bb78c9011d";
import {
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  getBusinessLedgerSnapshot,
} from "../finance/ledger-page.js?build=39bb78c9011d";
import {
  openBusinessLedgerForm,
  previewBusinessLedgerStockValue,
  updateBusinessLedgerForm,
} from "../finance/ledger-form.js?build=39bb78c9011d";
import {
  reverseBusinessLedgerEntry,
  saveBusinessLedgerEntry,
} from "../finance/ledger-entries.js?build=39bb78c9011d";
import { dashSetPeriod } from "../reports/dashboard.js?build=39bb78c9011d";
import { confirmCloseDay } from "../day/business-day.js?build=39bb78c9011d";
import { closePastSessionSheet } from "../day/past-sessions.js?build=39bb78c9011d";
import { setFirebaseEnvironment } from "../sync/environment.js?build=39bb78c9011d";
import { forcePushToFirebase } from "../sync/push.js?build=39bb78c9011d";
import { pullFromFirebase } from "../sync/pull.js?build=39bb78c9011d";
import {
  setAllProductionItemsUntracked,
} from "../sync/production-tools.js?build=39bb78c9011d";
import { runSyncDebug } from "../sync/debug.js?build=39bb78c9011d";
import { attemptLogin, confirmLogout } from "../auth/session.js?build=39bb78c9011d";
import {
  closeProfileSheet,
  closeUserMenu,
  showUserProfile,
  toggleUserMenu,
} from "../auth/user-menu.js?build=39bb78c9011d";
import { dismissInstall, triggerInstall } from "../pwa/install.js?build=39bb78c9011d";
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissAppUpdate,
  installAppUpdate,
} from "../pwa/updates.js?build=39bb78c9011d";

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
