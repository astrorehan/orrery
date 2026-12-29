#![no_std]
//! Stateless checks for a personal agent. The hub trusts no caller. This
//! contract has no keys, admin, storage, upgrade method or authority to spend.

use soroban_sdk::{contract, contractclient, contractimpl, Address, BytesN, Env, Map, Symbol, TryFromVal, Val, Vec};

type Fields = Map<Symbol, Val>;

#[contractclient(name = "HubClient")]
pub trait Hub {
    fn state(env: Env) -> Fields;
    fn execute_obligation(env: Env, id: u64);
    fn move_funds(env: Env, mover: Address, from: Symbol, to: Symbol, amount: i128) -> Fields;
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, map: &Fields, key: &str) -> T {
    let value = map.get(Symbol::new(env, key)).unwrap();
    T::try_from_val(env, &value).ok().unwrap()
}

fn checked(env: &Env, hub: &HubClient, owner: &Address) -> Fields {
    let state = hub.state();
    assert_eq!(field::<Address>(env, &state, "owner"), *owner);
    state
}

#[contract]
pub struct AgentGuard;

#[contractimpl]
impl AgentGuard {
    /// The server only simulates this call, with authorization enforced. The
    /// challenge binds the service, the one-time request and its exact settings.
    /// Even a published authorization cannot call either action below.
    pub fn agent_auth(env: Env, treasury: Address, owner: Address, action: Symbol, challenge: BytesN<32>) -> BytesN<32> {
        owner.require_auth();
        checked(&env, &HubClient::new(&env, &treasury), &owner);
        let _ = action;
        challenge
    }

    /// An older instalment may have landed through another helper since the
    /// agent checked. Never spend that consent on the next one with the same id.
    pub fn pay_due(env: Env, treasury: Address, owner: Address, id: u64, due: u64, total: i128) {
        let hub = HubClient::new(&env, &treasury);
        let state = checked(&env, &hub, &owner);
        let open: Vec<Fields> = field(&env, &state, "obligations");
        let o = open.iter().find(|o| field::<u64>(&env, o, "id") == id).unwrap();
        assert_eq!(field::<u64>(&env, &o, "due"), due);
        assert_eq!(field::<i128>(&env, &o, "amount") + field::<i128>(&env, &o, "max_fee"), total);
        hub.execute_obligation(&id);
    }

    /// The hub authenticates the fee account and applies its transfer rules.
    pub fn rebalance(env: Env, treasury: Address, owner: Address, mover: Address, from: Symbol, to: Symbol, amount: i128) -> Fields {
        let hub = HubClient::new(&env, &treasury);
        checked(&env, &hub, &owner);
        hub.move_funds(&mover, &from, &to, &amount)
    }
}

#[cfg(test)]
mod test;
