import {
  MongoNullDefaults,
  type RuntimeDataModel,
} from './mongo-null-defaults';

const scalar = (name: string, isRequired: boolean, extra = {}) => ({
  name,
  kind: 'scalar' as const,
  isList: false,
  isRequired,
  hasDefaultValue: false,
  type: 'String',
  ...extra,
});
const relation = (
  name: string,
  type: string,
  relationName: string,
  relationFromFields: string[] = [],
  isList = false,
) => ({
  name,
  kind: 'object' as const,
  isList,
  isRequired: false,
  hasDefaultValue: false,
  type,
  relationName,
  relationFromFields,
});

const dataModel: RuntimeDataModel = {
  models: {
    Order: {
      fields: [
        scalar('id', true, { hasDefaultValue: true }),
        scalar('user_id', true),
        scalar('delivery_address', false),
        scalar('status', true, { hasDefaultValue: true }),
        relation('user', 'User', 'OrderToUser', ['user_id']),
        relation('items', 'OrderItem', 'OrderToOrderItem', [], true),
      ],
    },
    OrderItem: {
      fields: [
        scalar('id', true, { hasDefaultValue: true }),
        scalar('order_id', true),
        scalar('product_id', false),
        scalar('item_selected_size', false),
        scalar('tags', false, { isList: true }),
        relation('order', 'Order', 'OrderToOrderItem', ['order_id']),
        relation('product', 'Product', 'OrderItemToProduct', ['product_id']),
      ],
    },
    Payment: {
      fields: [
        scalar('id', true, { hasDefaultValue: true }),
        scalar('order_id', false),
        scalar('provider_payment_id', false),
        relation('order', 'Order', 'OrderToPayment', ['order_id']),
      ],
    },
  },
};

describe('MongoNullDefaults', () => {
  const defaults = new MongoNullDefaults(dataModel);

  it('writes null for omitted optional scalars on create', () => {
    const args = defaults.apply('Order', 'create', {
      data: { user_id: 'u1' },
    });
    expect(args).toEqual({ data: { user_id: 'u1', delivery_address: null } });
  });

  it('keeps provided values and skips lists, defaults and required fields', () => {
    const args = defaults.apply('OrderItem', 'create', {
      data: { order_id: 'o1', product_id: 'p1' },
    });
    expect(args).toEqual({
      data: { order_id: 'o1', product_id: 'p1', item_selected_size: null },
    });
  });

  it('does not add FK scalars to checked inputs that use relation fields', () => {
    const args = defaults.apply('Payment', 'create', {
      data: { order: { connect: { id: 'o1' } } },
    });
    expect(args).toEqual({
      data: { order: { connect: { id: 'o1' } }, provider_payment_id: null },
    });
  });

  it('normalises nested creates without touching the back-reference FK', () => {
    const args = defaults.apply('Order', 'create', {
      data: {
        user_id: 'u1',
        items: { create: [{ product_id: 'p1' }, {}] },
      },
    });
    expect(args?.data).toEqual({
      user_id: 'u1',
      delivery_address: null,
      items: {
        create: [
          { product_id: 'p1', item_selected_size: null },
          { product_id: null, item_selected_size: null },
        ],
      },
    });
  });

  it('handles createMany and the create branch of upsert', () => {
    expect(
      defaults.apply('Payment', 'createMany', { data: [{ order_id: 'o1' }] }),
    ).toEqual({ data: [{ order_id: 'o1', provider_payment_id: null }] });

    expect(
      defaults.apply('Payment', 'upsert', {
        where: { id: 'x' },
        create: { provider_payment_id: 'pi_1' },
        update: { provider_payment_id: 'pi_2' },
      }),
    ).toEqual({
      where: { id: 'x' },
      create: { provider_payment_id: 'pi_1', order_id: null },
      update: { provider_payment_id: 'pi_2' },
    });
  });

  it('normalises creates nested inside updates but leaves updates alone', () => {
    const args = defaults.apply('Order', 'update', {
      where: { id: 'o1' },
      data: {
        delivery_address: undefined,
        items: { create: { product_id: 'p' } },
      },
    });
    expect(args?.data).toEqual({
      delivery_address: undefined,
      items: { create: { product_id: 'p', item_selected_size: null } },
    });
  });

  it('passes read operations through unchanged', () => {
    const args = { where: { delivery_address: null } };
    expect(defaults.apply('Order', 'findMany', args)).toBe(args);
  });
});
