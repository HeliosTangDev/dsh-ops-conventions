// model-chain 设置页（DSH 浏览器端，2027-01-01）。
// 只负责画界面与调用 DSH 的客户端服务：configForms 读写本行 volatile 配置，
// modelDirectories 提供与输入框模型菜单同源的已有模型目录。
(function () {
  "use strict";

  var ROW_ID = "dsh-ops-conventions-model-chain";

  function cleanEffort(value) {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  }

  function normalizeChain(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      var provider = typeof item.provider === "string" ? item.provider.trim() : "";
      var model = typeof item.model === "string" ? item.model.trim() : "";
      if (!provider || !model) continue;
      var sel = { provider: provider, model: model };
      var effort = cleanEffort(item.reasoningEffort);
      if (effort !== undefined) sel.reasoningEffort = effort;
      out.push(sel);
    }
    return out;
  }

  function validateChain(raw) {
    if (!Array.isArray(raw)) return { ok: false, error: "模型链必须是数组" };
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return { ok: false, error: "第 " + (i + 1) + " 项格式不正确" };
      }
      var provider = typeof item.provider === "string" ? item.provider.trim() : "";
      var model = typeof item.model === "string" ? item.model.trim() : "";
      if (!provider || !model) {
        return { ok: false, error: "第 " + (i + 1) + " 项缺少 provider 或 model" };
      }
      var sel = { provider: provider, model: model };
      var effort = cleanEffort(item.reasoningEffort);
      if (effort !== undefined) sel.reasoningEffort = effort;
      out.push(sel);
    }
    return { ok: true, chain: out };
  }

  function chainKey(item) {
    return [item.provider, item.model, item.reasoningEffort || ""].join("\u0000");
  }

  function sameChain(a, b) {
    var left = normalizeChain(a);
    var right = normalizeChain(b);
    if (left.length !== right.length) return false;
    for (var i = 0; i < left.length; i++) {
      if (chainKey(left[i]) !== chainKey(right[i])) return false;
    }
    return true;
  }

  function addChainItem(chain, selection) {
    var list = normalizeChain(chain);
    var one = validateChain([selection]);
    if (!one.ok) return { ok: false, chain: list, reason: one.error };
    var sel = one.chain[0];
    for (var i = 0; i < list.length; i++) {
      if (chainKey(list[i]) === chainKey(sel)) {
        return { ok: false, chain: list, reason: "该模型的这个档位已经在链中" };
      }
    }
    return { ok: true, chain: list.concat([sel]) };
  }

  function removeChainItem(chain, index) {
    var list = normalizeChain(chain);
    if (index < 0 || index >= list.length) return list;
    return list.filter(function (_, i) {
      return i !== index;
    });
  }

  function moveChainItem(chain, index, delta) {
    var list = normalizeChain(chain);
    var to = index + delta;
    if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
    var copy = list.slice();
    var tmp = copy[index];
    copy[index] = copy[to];
    copy[to] = tmp;
    return copy;
  }

  function setChainEffort(chain, index, effort) {
    var list = normalizeChain(chain);
    if (index < 0 || index >= list.length) return list;
    var value = cleanEffort(effort);
    return list.map(function (item, i) {
      if (i !== index) return item;
      var next = { provider: item.provider, model: item.model };
      if (value !== undefined) next.reasoningEffort = value;
      return next;
    });
  }

  function optionKey(provider, model) {
    return provider + "\u0000" + model;
  }

  function findModelInfo(entries, provider, modelId) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].group.id === provider && entries[i].model.id === modelId) return entries[i];
    }
    return null;
  }

  window.__ModuleLoader__.load({
    id: "dsh-ops-conventions",
    factory: function (require) {
      var React = require("react");
      var h = React.createElement;
      var inject = ["slots", "configForms", "modelDirectories"];

      function apply(ctx) {
        var form = ctx.configForms.get(ROW_ID);
        var models = ctx.modelDirectories;

        function textButton(label, onClick, opts) {
          opts = opts || {};
          return h(
            "button",
            {
              type: "button",
              onClick: onClick,
              disabled: !!opts.disabled,
              "aria-label": opts.ariaLabel || label,
              title: opts.title || undefined,
              style: {
                padding: "4px 9px",
                border: "1px solid var(--dsw-alias-border-l1, #d0d5dd)",
                borderRadius: "6px",
                background: opts.primary
                  ? "var(--dsw-alias-brand-primary, #2f6fed)"
                  : "var(--dsw-alias-bg-l1, transparent)",
                color: opts.primary ? "#fff" : "inherit",
                cursor: opts.disabled ? "default" : "pointer",
                opacity: opts.disabled ? 0.5 : 1,
                fontSize: "13px",
                lineHeight: "20px",
              },
            },
            label,
          );
        }

        function ModelChainPanel() {
          var snapPair = React.useState(function () {
            return form.getSnapshot();
          });
          var snap = snapPair[0];
          var setSnap = snapPair[1];
          var catPair = React.useState(function () {
            return models.catalogState.getSnapshot();
          });
          var cat = catPair[0];
          var setCat = catPair[1];
          var draftPair = React.useState(null);
          var draft = draftPair[0];
          var setDraft = draftPair[1];
          var selectedPair = React.useState("");
          var selected = selectedPair[0];
          var setSelected = selectedPair[1];
          var busyPair = React.useState(false);
          var busy = busyPair[0];
          var setBusy = busyPair[1];
          var messagePair = React.useState("");
          var message = messagePair[0];
          var setMessage = messagePair[1];

          React.useEffect(function () {
            return form.subscribe(function () {
              setSnap(form.getSnapshot());
            });
          }, []);
          React.useEffect(function () {
            var store = models.catalogState;
            var refresh = function () {
              setCat(store.getSnapshot());
            };
            var off = store.subscribe(refresh);
            if (store.getSnapshot().status === "idle") {
              try {
                models.readCatalog().catch(function () {});
              } catch (e) {
                /* 页面会通过 catalogState 显示错误 */
              }
            }
            return off;
          }, []);

          var status = snap && snap.status;
          var saved = status === "ready" ? normalizeChain(snap.value && snap.value.modelChain) : [];
          var chain = draft === null ? saved : normalizeChain(draft);
          var dirty = draft !== null && !sameChain(draft, saved);
          var readonly = !(status === "ready" && snap.writable === true);
          var catStatus = cat && cat.status;
          var rawGroups = cat && cat.value && Array.isArray(cat.value.groups) ? cat.value.groups : [];
          var groups = rawGroups;
          try {
            if (models.pickerGroups) groups = models.pickerGroups(rawGroups);
          } catch (e) {
            groups = rawGroups;
          }
          var entries = [];
          for (var gi = 0; gi < groups.length; gi++) {
            var g = groups[gi];
            var gmodels = g && Array.isArray(g.models) ? g.models : [];
            for (var mi = 0; mi < gmodels.length; mi++) {
              entries.push({ group: g, model: gmodels[mi] });
            }
          }

          if (status === "loading" || status === undefined) {
            return h("p", { style: { margin: 0 } }, "正在读取 model-chain 配置…");
          }
          if (status === "unavailable") {
            return h(
              "p",
              { style: { margin: 0 } },
              "model-chain 组件当前未加载或未提供可编辑配置（请确认该组件行已启用）。",
            );
          }

          var onAdd = function () {
            if (!selected) {
              setMessage("先在下拉框里选一个模型。");
              return;
            }
            var found = null;
            for (var i = 0; i < entries.length; i++) {
              if (optionKey(entries[i].group.id, entries[i].model.id) === selected) {
                found = entries[i];
                break;
              }
            }
            if (!found) {
              setMessage("选中的模型不在当前模型目录中。");
              return;
            }
            var added = addChainItem(chain, { provider: found.group.id, model: found.model.id });
            if (!added.ok) {
              setMessage(added.reason);
              return;
            }
            setDraft(added.chain);
            setSelected("");
            setMessage("");
          };

          var onSave = function () {
            setMessage("");
            var checked = validateChain(chain);
            if (!checked.ok) {
              setMessage(checked.error);
              return;
            }
            if (readonly) {
              setMessage("当前配置为只读，无法保存。");
              return;
            }
            setBusy(true);
            Promise.resolve()
              .then(function () {
                return form.mutate(
                  [{ op: "set", path: ["modelChain"], value: checked.chain }],
                  snap.revision,
                );
              })
              .then(
                function (ok) {
                  setBusy(false);
                  if (ok) {
                    setDraft(null);
                    setMessage("已保存，下一次模型选择/失败切换按新链生效。");
                  } else {
                    setMessage("保存未被接受（可能配置已被其他窗口更新）；草稿保留在这里，可核对后再保存。");
                  }
                },
                function (err) {
                  setBusy(false);
                  setMessage("保存失败：" + String((err && err.message) || err));
                },
              );
          };

          var catalogNote = null;
          if (catStatus === "error") {
            catalogNote = h(
              "p",
              { style: { margin: "8px 0", color: "var(--dsw-alias-danger, #e5484d)", fontSize: "13px" } },
              "模型目录读取失败：" + String((cat && cat.error) || "未知错误") + " ",
              textButton(
                "重试",
                function () {
                  try {
                    if (models.refreshCatalog) models.refreshCatalog().catch(function () {});
                    else models.readCatalog().catch(function () {});
                  } catch (e) {
                    /* 保持错误提示 */
                  }
                },
                {},
              ),
            );
          } else if (catStatus !== "ready") {
            catalogNote = h(
              "p",
              { style: { margin: "8px 0", opacity: 0.7, fontSize: "13px" } },
              "正在读取已有模型目录…（链的排序仍可用）",
            );
          }

          var rows = chain.map(function (item, index) {
            var info = findModelInfo(entries, item.provider, item.model);
            var modelName = info && info.model && info.model.name ? info.model.name : item.model;
            var groupName = info && info.group && info.group.name ? info.group.name : item.provider;
            var reasoning = info && info.model && info.model.reasoning;
            var effortOptions = [{ id: "", name: "Auto（默认）" }];
            if (reasoning && Array.isArray(reasoning.efforts)) {
              for (var ei = 0; ei < reasoning.efforts.length; ei++) {
                var eff = reasoning.efforts[ei];
                if (eff && typeof eff.id === "string") {
                  effortOptions.push({ id: eff.id, name: typeof eff.name === "string" && eff.name ? eff.name : eff.id });
                }
              }
            }
            if (
              item.reasoningEffort &&
              !effortOptions.some(function (o) {
                return o.id === item.reasoningEffort;
              })
            ) {
              effortOptions.push({ id: item.reasoningEffort, name: item.reasoningEffort + "（当前值）" });
            }
            return h(
              "li",
              {
                key: chainKey(item) + ":" + index,
                style: {
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "8px",
                  padding: "8px 0",
                  borderTop: index === 0 ? "none" : "1px solid var(--dsw-alias-border-l2, #e4e7ec)",
                },
              },
              h("span", { style: { minWidth: "2em", opacity: 0.7 } }, String(index + 1) + "."),
              h(
                "span",
                { style: { flex: "1 1 160px", minWidth: "120px" } },
                modelName,
                h("span", { style: { opacity: 0.65, marginLeft: "6px", fontSize: "12px" } }, groupName + " / " + item.model),
              ),
              h(
                "label",
                { style: { display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "13px" } },
                "档位",
                h(
                  "select",
                  {
                    value: item.reasoningEffort || "",
                    disabled: busy || readonly,
                    "aria-label": "第 " + (index + 1) + " 项推理档位",
                    onChange: function (event) {
                      setDraft(setChainEffort(chain, index, event.target.value));
                      setMessage("");
                    },
                    style: { padding: "3px 6px", borderRadius: "6px" },
                  },
                  effortOptions.map(function (o) {
                    return h("option", { key: o.id, value: o.id }, o.name);
                  }),
                ),
              ),
              textButton(
                "↑",
                function () {
                  setDraft(moveChainItem(chain, index, -1));
                  setMessage("");
                },
                { disabled: busy || readonly || index === 0, ariaLabel: "上移第 " + (index + 1) + " 项" },
              ),
              textButton(
                "↓",
                function () {
                  setDraft(moveChainItem(chain, index, 1));
                  setMessage("");
                },
                {
                  disabled: busy || readonly || index === chain.length - 1,
                  ariaLabel: "下移第 " + (index + 1) + " 项",
                },
              ),
              textButton(
                "删除",
                function () {
                  setDraft(removeChainItem(chain, index));
                  setMessage("");
                },
                { disabled: busy || readonly, ariaLabel: "删除第 " + (index + 1) + " 项" },
              ),
            );
          });

          var optionEls = [h("option", { key: "", value: "" }, "选择已有模型…")];
          for (var gi2 = 0; gi2 < groups.length; gi2++) {
            var group2 = groups[gi2];
            var groupModels = group2 && Array.isArray(group2.models) ? group2.models : [];
            if (!groupModels.length) continue;
            optionEls.push(
              h(
                "optgroup",
                { key: group2.id, label: group2.name || group2.id },
                groupModels.map(function (m) {
                  return h(
                    "option",
                    { key: optionKey(group2.id, m.id), value: optionKey(group2.id, m.id) },
                    m.name || m.id,
                  );
                }),
              ),
            );
          }

          return h(
            "section",
            { style: { display: "flex", flexDirection: "column", gap: "10px", maxWidth: "820px" } },
            h("h4", { style: { margin: 0, fontSize: "15px" } }, "模型优先级链"),
            h(
              "p",
              { style: { margin: 0, opacity: 0.75, fontSize: "13px", lineHeight: "20px" } },
              "顺序就是自动切换顺序：新会话启动用第 1 项；额度/限流类失败后依次换下一项。链为空则不启用自动切换。",
            ),
            catalogNote,
            chain.length
              ? h(
                  "ul",
                  { style: { listStyle: "none", padding: 0, margin: 0 } },
                  rows,
                )
              : h(
                  "p",
                  { style: { margin: "4px 0", opacity: 0.75, fontSize: "13px" } },
                  "还没有模型。先从下方选择一个加入。",
                ),
            h(
              "div",
              { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
              h(
                "select",
                {
                  value: selected,
                  disabled: busy || readonly || entries.length === 0,
                  "aria-label": "选择一个已有模型加入链",
                  onChange: function (event) {
                    setSelected(event.target.value);
                  },
                  style: { padding: "5px 8px", borderRadius: "6px", minWidth: "240px", maxWidth: "100%" },
                },
                optionEls,
              ),
              textButton("加入链尾", onAdd, { disabled: busy || readonly || !selected }),
            ),
            h(
              "div",
              { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } },
              textButton(busy ? "保存中…" : "保存", onSave, {
                primary: true,
                disabled: busy || readonly || !dirty,
              }),
              textButton(
                "放弃修改",
                function () {
                  setDraft(null);
                  setMessage("");
                },
                { disabled: busy || draft === null },
              ),
              dirty ? h("span", { style: { opacity: 0.7, fontSize: "13px" } }, "有未保存的修改") : null,
              readonly
                ? h("span", { style: { opacity: 0.7, fontSize: "13px" } }, "当前配置只读，无法修改。")
                : null,
            ),
            message
              ? h("p", { role: "status", style: { margin: 0, fontSize: "13px" } }, message)
              : null,
          );
        }

        function ModelChainPage(props) {
          if (props && props.view === "summary") return null;
          return h(ModelChainPanel, {});
        }

        ctx.slots.inject("plugins.row.config", function () {
          return ctx.slots.register(
            {
              name: "plugins.row.config",
              key: "dsh-ops-conventions#" + ROW_ID,
            },
            ModelChainPage,
          );
        });
      }

      return {
        inject: inject,
        apply: apply,
        __pure: {
          normalizeChain: normalizeChain,
          validateChain: validateChain,
          chainKey: chainKey,
          sameChain: sameChain,
          addChainItem: addChainItem,
          removeChainItem: removeChainItem,
          moveChainItem: moveChainItem,
          setChainEffort: setChainEffort,
        },
      };
    },
  });
})();
