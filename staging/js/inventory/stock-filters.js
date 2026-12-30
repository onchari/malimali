// Category, tracking and text filters for the stock list.

import { escapeHtml } from "../core/format.js?build=bd037c5a621a";
import { types } from "./catalog-state.js?build=bd037c5a621a";
import {
  _sortTypes,
  getTypeRecord,
  isCategoryActive,
  isDescendantOfType,
} from "./category-tree.js?build=bd037c5a621a";
import { renderList } from "./stock-list.js?build=bd037c5a621a";
import { onSellSearch } from "../sales/sell-search.js?build=bd037c5a621a";

export function updateCategoryScrollButtons(navigation) {
  const scroller = navigation.querySelector("[data-category-filter-scroll]");
  const backwardButton = navigation.querySelector('[data-category-scroll="-1"]');
  const forwardButton = navigation.querySelector('[data-category-scroll="1"]');
  if (!scroller || !backwardButton || !forwardButton) return;

  const maxScrollLeft = Math.max(
    0,
    scroller.scrollWidth - scroller.clientWidth,
  );
  backwardButton.disabled = maxScrollLeft <= 1 || scroller.scrollLeft <= 1;
  forwardButton.disabled =
    maxScrollLeft <= 1 || scroller.scrollLeft >= maxScrollLeft - 1;
}

export function handleCategoryScrollClick(event) {
  const button = event.target.closest("[data-category-scroll]");
  if (!button || button.disabled) return;
  const navigation = button.closest(".inventory-category-navigation");
  const scroller = navigation?.querySelector("[data-category-filter-scroll]");
  if (!scroller) return;

  const direction = Number(button.dataset.categoryScroll);
  scroller.scrollBy({
    left: direction * Math.max(scroller.clientWidth * 0.8, 120),
    behavior: "auto",
  });
}

export let activeTypeFilter = "all";
export let activeTrackingFilter = "all";

export function itemMatchesTypeFilter(item, filterName) {
  if (filterName === "all") return true;
  if (filterName === "incomplete") return !!item.incomplete;
  if ((item.type || "") === filterName) return true;
  const itemRec = getTypeRecord(item.type);
  const filterRec = getTypeRecord(filterName);
  if (itemRec && filterRec && isDescendantOfType(itemRec, filterRec.id))
    return true;
  return false;
}

export function itemMatchesTrackingFilter(item, filterName) {
  if (filterName === "all") return true;
  if (filterName === "record") return item.isRecord !== false;
  if (filterName === "track") return item.isRecord === false;
  return false;
}

export function renderTypeChips() {
  const chipContainers = document.querySelectorAll("[data-stocklist-chips]");
  if (!chipContainers.length) return;
  const topActive = types
    .filter((t) => t.parentId == null && isCategoryActive(t))
    .sort(_sortTypes);
  const options = [
    { value: "all", label: "All items" },
    {
      value: "incomplete",
      label: "Incomplete",
    },
    ...topActive.map((type) => ({
      value: type.name,
      label: type.name,
    })),
  ];
  const selectedOption =
    options.find((option) => option.value === activeTypeFilter) || options[0];
  if (activeTypeFilter !== selectedOption.value)
    activeTypeFilter = selectedOption.value;
  chipContainers.forEach((chips) => {
    chips.innerHTML = `
      <div class="inventory-category-filter-group">
        <div class="inventory-category-navigation">
          <button
            type="button"
            class="inventory-category-scroll-button"
            data-category-scroll="-1"
            aria-label="Scroll categories backward"
            title="Previous categories"
            disabled
          ><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
          <div class="inventory-filter-bar" data-category-filter-scroll role="group" aria-label="Filter stock by category">
          ${options
            .map(
              (option) => `
                <button
                  type="button"
                  class="inventory-category-chip${activeTypeFilter === option.value ? " active" : ""}"
                  data-type-filter="${escapeHtml(option.value)}"
                  aria-pressed="${activeTypeFilter === option.value}"
                >${escapeHtml(option.label)}</button>`,
            )
            .join("")}
          </div>
          <button
            type="button"
            class="inventory-category-scroll-button"
            data-category-scroll="1"
            aria-label="Scroll categories forward"
            title="Next categories"
            disabled
          ><span aria-hidden="true">&gt;</span></button>
        </div>
      </div>`;
    chips.querySelectorAll("[data-type-filter]").forEach((button) => {
      button.addEventListener("click", () =>
        setTypeFilter(button.dataset.typeFilter),
      );
    });
    chips
      .querySelectorAll(".inventory-category-navigation")
      .forEach((navigation) => {
        const scroller = navigation.querySelector(
          "[data-category-filter-scroll]",
        );
        scroller.addEventListener(
          "scroll",
          () => updateCategoryScrollButtons(navigation),
          { passive: true },
        );
        updateCategoryScrollButtons(navigation);
      });
  });
}

function setTypeFilter(name) {
  activeTypeFilter = name;
  renderList();
  requestAnimationFrame(() => {
    document
      .querySelectorAll('[data-category-filter-scroll]')
      .forEach((scroller) => {
        const button = Array.from(
          scroller.querySelectorAll("[data-type-filter]"),
        ).find(
          (chip) => chip.dataset.typeFilter === name,
        );
        if (!button) return;
        const scrollerRect = scroller.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        if (
          buttonRect.left < scrollerRect.left ||
          buttonRect.right > scrollerRect.right
        ) {
          scroller.scrollTo({
            left:
              scroller.scrollLeft +
              buttonRect.left -
              scrollerRect.left -
              (scrollerRect.width - buttonRect.width) / 2,
            behavior: "smooth",
          });
        }
      });
  });
}

export function onInventorySearch(val, source) {
  document.querySelectorAll("[data-stocklist]").forEach((component) => {
    const search = component.querySelector("[data-stocklist-search]");
    const clearButton = component.querySelector(
      "[data-stocklist-search-clear]",
    );
    if (search && search !== source) search.value = val;
    if (clearButton) clearButton.style.display = val ? "flex" : "none";
  });
  renderList();
  if (source?.closest("[data-stocklist-sales]")) {
    onSellSearch(val, source);
  }
}

export function clearInventorySearch(trigger) {
  const component = trigger?.closest("[data-stocklist]");
  const inp =
    component?.querySelector("[data-stocklist-search]") ||
    document.querySelector("[data-stocklist-search]");
  if (inp) {
    inp.value = "";
    onInventorySearch("", inp);
    inp.focus();
  } else {
    renderList();
  }
}

// Imported variables are read-only, so other modules change these through setters.
export function setActiveTypeFilter(value) {
  activeTypeFilter = value;
  return value;
}
export function setActiveTrackingFilter(value) {
  activeTrackingFilter = value;
  return value;
}
