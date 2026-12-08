# Glossary Map

## Contexts

- [Automatization](./packages/automatization/GLOSSARY.md): scheduling private-pool payments and the notes those payments create
- [Blend](./packages/integrations/blend/GLOSSARY.md): размещение приватного актива в пуле Blend и возврат в приватный пул
- [XCCY](./packages/integrations/xccy/GLOSSARY.md): размещение приватного актива в LockYield и возврат выплаты в приватный пул

## Relationships

- **Automatization → Private pool**: a Plan creates notes in the private pool. A note that already exists there is spent as it is and does not take the Plan's note random
- **Приватный пул → Blend**: базовый актив выходит из приватного пула на адрес interest deposit и возвращается публичным депозитом обратно в приватный пул
- **Blend → Приватный пул**: пул, резерв, доли и позиция значат то же, что в пользовательской модели Blend. Interest Deposit — отдельная запись адаптера, не позиция пула
- **Приватный пул → XCCY**: базовый актив выходит из приватного пула на адрес interest deposit и возвращается публичным депозитом обратно в приватный пул
- **XCCY → Приватный пул**: Interest Deposit здесь — размещение одного G в LockYield ради процента. Рынок, зафиксированная ставка и время выхода описывают это размещение. Слово то же, что у Blend; позиция пула Blend остаётся отдельным понятием
