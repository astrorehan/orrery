/** Our contracts on Stellar's testnet. Written by scripts/deploy.sh, so don't change it by hand. */
export const testnet = {
    rpc: "https://soroban-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    explorer: "https://stellar.expert/explorer/testnet",
    token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    passkeyVerifier: "CBA3JIANRB2UGZ4ZDPQBGXHEDLTLJK3ND6VOL63N4NB6J427GNOS7RRY",
    recoveryPolicy: "CDHYILRKNS4RDUX6H74JMX65VTD733CCZCFVJPEE4CGUFZJHWGKEN65K",
    limitPolicy: "CDATH6HMHVHGNIGYTW6MJRNAVJU2SLF54ZUUNPLRJ2JE73NV3F5JKJFF",
    code: {
        account: "d3488ec1e7defe9861c221bbbb1bc26ae87322b174ce27344ad18e6945024575",
        guardian: "81e18eec1019322dd2601cb1365e46fc15f25db1b3cdb7137b42f35d672050eb",
        verifier: "2beac8ba9098678a548e8c9f90bcee0d4996792b500b64d1055e9e3458d2cba1",
        directory: "71a46b7b6c3243f2c3b465ef582f319ab1b10354a439523e4f93e81ee35e6dbd",
    },
    google: {
        clientId: "1004066603843-pjfoofvuk081oisq5v73u1eosesbjg65.apps.googleusercontent.com",
        directory: "CB34JWXEKYT5HOPVDX23UF2IYHQJT4AFNOPCXXXH4OGT63D42EINYLYQ",
        verifier: "CDUU64ROD5B2NNCP7SNSL2LC3ODU2IJHNAYN5MMU366ZELOWLLZIGHPX",
        keys: "CBPX77CQU7FY25CZWJ55MDTTWZLHN6XF6YDWWAOUJJP2ARCFVIGYPPRI",
        shortestWait: 17280,
        highestLimit: "10000000000",
    },
    practice: {
        clientId: "letmein-practice",
        directory: "CBHBTHSUBLFC73S53JLDBWOZHGIUHUNYTP5FNEEGPZEWCHHVYSR22ZSV",
        verifier: "CCEQTZQWZWINKFG3XK63DDSCHMW73FBSZSHGNMP6OP4GL6L2SOYLRMAC",
        keys: "CAA2RV6QLCOHOECGQ7J3I4YVDFWPODBLM57OX5NIE5UT4ZHFH7JXORK5",
        shortestWait: 12,
        highestLimit: "10000000000",
    },
};
