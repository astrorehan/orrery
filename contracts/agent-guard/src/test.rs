use super::*;
use soroban_sdk::{map, symbol_short, testutils::{Address as _, EnvTestConfig}, vec, IntoVal};

#[contract]
struct TestHub;

#[contractimpl]
impl TestHub {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&symbol_short!("owner"), &owner);
    }

    pub fn state(env: Env) -> Fields {
        let owner: Address = env.storage().instance().get(&symbol_short!("owner")).unwrap();
        let entry: Fields = map![&env,
            (symbol_short!("id"), 1_u64.into_val(&env)),
            (symbol_short!("due"), 12_u64.into_val(&env)),
            (symbol_short!("amount"), 10_i128.into_val(&env)),
            (symbol_short!("max_fee"), 2_i128.into_val(&env))
        ];
        map![&env,
            (symbol_short!("owner"), owner.into_val(&env)),
            (Symbol::new(&env, "obligations"), vec![&env, entry].into_val(&env))
        ]
    }

    pub fn execute_obligation(env: Env, id: u64) {
        assert_eq!(id, 1);
        env.storage().instance().set(&symbol_short!("paid"), &id);
    }

    pub fn move_funds(env: Env, mover: Address, from: Symbol, to: Symbol, amount: i128) -> Fields {
        mover.require_auth();
        assert_eq!((from, to, amount), (symbol_short!("vault"), symbol_short!("arc"), 10));
        map![&env, (symbol_short!("accepted"), true.into_val(&env))]
    }
}

fn setup() -> (Env, Address, Address, Address) {
    let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
    let owner = Address::generate(&env);
    let hub = env.register(TestHub, (&owner,));
    let guard = env.register(AgentGuard, ());
    (env, owner, hub, guard)
}

#[test]
fn authentication_requires_the_actual_owner() {
    let (env, owner, hub, guard) = setup();
    let client = AgentGuardClient::new(&env, &guard);
    let challenge = BytesN::from_array(&env, &[7; 32]);
    let action = symbol_short!("save");
    assert!(client.try_agent_auth(&hub, &owner, &action, &challenge).is_err());
    env.mock_all_auths();
    assert!(client.try_agent_auth(&hub, &Address::generate(&env), &action, &challenge).is_err());
    assert_eq!(client.agent_auth(&hub, &owner, &action, &challenge), challenge);
    assert_eq!(env.auths()[0].0, owner);
}

#[test]
fn pay_only_the_same_instalment_with_the_same_total_and_owner() {
    let (env, owner, hub, guard) = setup();
    let client = AgentGuardClient::new(&env, &guard);
    assert!(client.try_pay_due(&hub, &owner, &1, &11, &12).is_err());
    assert!(client.try_pay_due(&hub, &owner, &1, &12, &10).is_err());
    assert!(client.try_pay_due(&hub, &owner, &2, &12, &12).is_err());
    assert!(client.try_pay_due(&hub, &Address::generate(&env), &1, &12, &12).is_err());
    client.pay_due(&hub, &owner, &1, &12, &12);
    env.as_contract(&hub, || assert_eq!(env.storage().instance().get::<_, u64>(&symbol_short!("paid")), Some(1)));
}

#[test]
fn transfer_checks_the_owner_and_leaves_the_caller_check_to_the_hub() {
    let (env, owner, hub, guard) = setup();
    let client = AgentGuardClient::new(&env, &guard);
    let mover = Address::generate(&env);
    let (from, to) = (symbol_short!("vault"), symbol_short!("arc"));
    assert!(client.try_rebalance(&hub, &owner, &mover, &from, &to, &10).is_err());
    env.mock_all_auths_allowing_non_root_auth();
    assert!(client.try_rebalance(&hub, &mover, &mover, &from, &to, &10).is_err());
    let result = client.rebalance(&hub, &owner, &mover, &from, &to, &10);
    assert!(field::<bool>(&env, &result, "accepted"));
}
